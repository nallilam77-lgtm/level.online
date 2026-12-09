// RECARGA ASISTIDA DESDE EL MINI CHAT DE SOPORTE (2026-12-08).
// La IA NUNCA decide ni ejecuta dinero: solo propone. La compra la confirma el cliente con un botón
// y la ejecuta ESTE módulo, por el mismo camino transaccional de la tienda:
//   1. intento en soporte_compras (un "en_curso" por cuenta) con su idPedido propio;
//   2. claim atómico del pago con motor-pagos.tomarPago (pagos_tomar: FOR UPDATE SKIP LOCKED);
//   3. juego.recargar dentro de conHistorial con req.idPedidoForzado = ese mismo idPedido
//      (la tienda vuelve a tomar el pago con el mismo id → repetido:true → usa ESE pago, nunca otro);
//   4. el cierre normal de la tienda marca el pago usado / en revisión; nunca se libera.
// Va en api/recargar.js (180 s) porque esperar un código de Central One puede tardar; ia-soporte tiene 30 s.
import { randomUUID } from 'node:crypto';
import { supabaseActivo, leer, leerDonde, guardar, actualizar, usuarioDelToken } from './supabase.js';
import { tokenDe, conHistorial } from './historial.js';
import { cargarJuego } from './juegos/index.js';
import { tomarPago, MARGEN_BS } from './motor-pagos.js';
import { limpiarMontoVES, formatearVES } from './recarga-comun.js';
import { obtenerIp, permitirUso } from './limitador.js';
import { PAQUETE_VALIDO } from './validacion.js';

// Juegos que el chat puede recargar (los manuales piden contraseña: se hacen en la página).
// campoId/campoPaquete: el nombre EXACTO que espera el recargar de cada juego.
const JUEGOS = {
  freefire: { nombre: 'Free Fire', campoId: 'id', campoPaquete: 'paquete', idRegex: /^\d{5,15}$/, valida: true },
  bloodstrike: { nombre: 'Blood Strike', campoId: 'id', campoPaquete: 'paquete', idRegex: /^\d{5,15}$/, valida: true },
  mobilelegends: { nombre: 'Mobile Legends', campoId: 'id', campoPaquete: 'paquete', idRegex: /^\d{3,15}$/, zona: true, valida: true },
  roblox: { nombre: 'Roblox', campoId: 'user', campoPaquete: 'producto', idRegex: /^[A-Za-z0-9_]{2,30}$/, valida: false },
  giftcards: { nombre: 'Gift Cards', campoPaquete: 'producto', sinId: true, valida: false },
  arenabreakout: { nombre: 'Arena Breakout', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  arenabreakoutinfinite: { nombre: 'Arena Breakout Infinite', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  pubgmobile: { nombre: 'PUBG Mobile', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: true },
  honorofkings: { nombre: 'Honor of Kings', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  monsterhunteroutlanders: { nombre: 'Monster Hunter Outlanders', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  farlight: { nombre: 'Farlight 84', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  marvelrivals: { nombre: 'Marvel Rivals', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
  lordsmobile: { nombre: 'Lords Mobile', campoId: 'id', campoPaquete: 'paquete', idRegex: /^[A-Za-z0-9._-]{3,40}$/, valida: false, confirma: true },
};

const DIAS_PAGO = 3;
const dentroPlazo = (iso) => {
  const t = Date.parse(iso); const ahora = Date.now();
  return Number.isFinite(t) && t >= ahora - DIAS_PAGO * 864e5 && t <= ahora;
};

function respuestaFalsa() {
  const r = { statusCode: 200, cuerpo: null, headersSent: false };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (c) => { r.cuerpo = c; r.headersSent = true; return r; };
  r.send = r.json; r.setHeader = () => r; r.end = () => { r.headersSent = true; return r; };
  return r;
}

/** Catálogo normalizado del juego: [{ nombre, precio }] con el precio numérico del servidor. */
async function catalogoDe(juego) {
  const modulo = await cargarJuego(juego);
  if (!modulo) return null;
  const res = respuestaFalsa();
  await modulo.acciones.precios({ method: 'GET', query: { juego }, headers: {}, body: {}, socket: {} }, res);
  const cuerpo = res.cuerpo || {};
  if (juego === 'roblox' || juego === 'giftcards') {
    const precios = cuerpo.precios || {};
    const stock = cuerpo.stock || {};
    return Object.keys(precios)
      .filter((n) => stock[n] !== 'agotado')
      .map((n) => ({ nombre: n, precio: limpiarMontoVES(precios[n]) }))
      .filter((p) => p.precio > 0);
  }
  return (cuerpo.catalogo || [])
    .map((p) => ({ nombre: String(p.diamantes || p.paquete || p.producto || '').trim(), precio: limpiarMontoVES(p.precio) }))
    .filter((p) => p.nombre && p.precio > 0);
}

/**
 * Consulta de SOLO LECTURA de una referencia (últimos 5). Nunca aparta ni modifica nada.
 * Devuelve { estado, monto, referencia, recibido, pedido?, paquetes? }.
 */
export async function consultarReferencia(ultimos5, juegoId) {
  const cinco = String(ultimos5 || '').replace(/\D/g, '').slice(-5);
  if (!/^\d{5}$/.test(cinco)) return { estado: 'formato' };
  const [pagos, usados, recargas] = await Promise.all([
    leerDonde('pagos', `referencia=like.*${cinco}&order=recibido.desc&limit=5`, 'referencia,monto,estado,recibido,id_pedido,juego').catch(() => []),
    leerDonde('pagos_usados', `referencia=like.*${cinco}&order=usado.desc&limit=5`, 'referencia,usado').catch(() => []),
    leerDonde('recargas', `referencia=eq.${cinco}&order=creado.desc&limit=5`, 'id_pedido,juego,paquete,cuenta,estado,creado').catch(() => []),
  ]);
  const lista = Array.isArray(pagos) ? pagos : [];
  const huellas = Array.isArray(usados) ? usados : [];
  const pedidos = Array.isArray(recargas) ? recargas : [];
  const usada = lista.find((p) => p.estado === 'usado') || huellas[0];
  if (usada) {
    const ped = pedidos.find((r) => r.id_pedido === usada.id_pedido) || pedidos[0];
    return {
      estado: 'usada', referencia: usada.referencia, usado: usada.usado || null,
      pedido: ped ? { juego: ped.juego, paquete: ped.paquete, estado: ped.estado, id_pedido: ped.id_pedido } : null,
    };
  }
  const libre = lista.find((p) => p.estado === 'verificado' && dentroPlazo(p.recibido) && Number(p.monto) > 0);
  if (libre) {
    const out = { estado: 'libre', referencia: libre.referencia, monto: Number(libre.monto), recibido: libre.recibido };
    if (juegoId && JUEGOS[juegoId]) {
      const catalogo = await catalogoDe(juegoId).catch(() => null);
      out.paquetes = (catalogo || []).filter((p) => p.precio <= Number(libre.monto) + MARGEN_BS);
      out.juego = juegoId;
    }
    return out;
  }
  const enProceso = lista.find((p) => p.estado === 'en_proceso');
  if (enProceso) return { estado: 'en_proceso', referencia: enProceso.referencia };
  const porCompletar = lista.find((p) => p.estado === 'por_completar');
  if (porCompletar) return { estado: 'por_completar', referencia: porCompletar.referencia };
  if (lista.length) return { estado: 'vencida', referencia: lista[0].referencia, recibido: lista[0].recibido };
  return { estado: 'no_existe' };
}

/** Intento en curso de la cuenta: reusa el mismo idPedido si es la misma compra (reintento idempotente). */
async function intentoDe(usuario, datos) {
  const [curso] = (await leerDonde('soporte_compras', `usuario=eq.${usuario}&estado=eq.en_curso&limit=1`, '*').catch(() => [])) || [];
  if (curso) {
    const misma = curso.ultimos5 === datos.ultimos5 && curso.juego === datos.juego
      && curso.paquete === datos.paquete && String(curso.id_jugador || '') === String(datos.idJugador || '');
    if (!misma) return { error: 'Ya tienes una recarga asistida en curso. Espera a que termine o consulta su estado.' };
    return { intento: curso };
  }
  const id_pedido = randomUUID();
  try {
    await guardar('soporte_compras', {
      usuario, ultimos5: datos.ultimos5, juego: datos.juego, paquete: datos.paquete,
      id_jugador: datos.idJugador || null, id_pedido, estado: 'en_curso',
    });
  } catch (error) {
    if (!/Supabase 409/.test(error.message)) throw error;
    const [otra] = (await leerDonde('soporte_compras', `usuario=eq.${usuario}&estado=eq.en_curso&limit=1`, '*')) || [];
    if (!otra) throw error;
    return { intento: otra };
  }
  const [fila] = (await leer('soporte_compras', { id_pedido }, '*')) || [];
  return { intento: fila };
}

async function cerrarIntento(id_pedido, estado, resultado) {
  await actualizar('soporte_compras', `id_pedido=eq.${encodeURIComponent(id_pedido)}`, {
    estado, resultado, actualizado: new Date().toISOString(),
  }).catch((e) => console.error('⚠️ chat-compras: no se pudo cerrar el intento:', e.message));
}

/** POST /api/recargar?accion=chat_comprar — la confirma el cliente, la ejecuta el servidor. */
export async function chatComprar(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // El chat de soporte ya NO procesa recargas (decisión del dueño 2026-12-09): solo consulta y explica.
  // Las recargas se hacen en la página del juego. Se deja el camino cerrado para que nadie lo use por error.
  return res.status(403).json({ status: 'error', message: 'El chat no procesa recargas. Haz la recarga desde la página del juego.' });
  /* eslint-disable no-unreachable */
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'Las recargas no están disponibles ahora.' });
  const usuario = await usuarioDelToken(tokenDe(req));
  if (!usuario) return res.status(401).json({ status: 'error', message: 'Entra con tu cuenta para recargar desde el chat.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const juego = String(b.juego || '');
  const config = JUEGOS[juego];
  if (!config) return res.status(400).json({ status: 'error', message: 'Ese juego se recarga desde su página, no desde el chat.' });
  const minutos = await permitirUso(`chatcompra:${usuario}`);
  if (minutos > 0) return res.status(429).json({ status: 'error', message: `Espera ${minutos} minutos antes de otra recarga asistida.` });

  const ultimos5 = String(b.referencia || '').replace(/\D/g, '').slice(-5);
  const paquete = String(b.paquete || '').trim();
  const idJugador = String(b.id || '').trim();
  const zona = String(b.zona || '').trim();
  if (!/^\d{5}$/.test(ultimos5) || !paquete || !PAQUETE_VALIDO.test(paquete)) {
    return res.status(400).json({ status: 'error', message: 'Falta la referencia (5 dígitos) o el paquete.' });
  }
  if (!config.sinId && !config.idRegex.test(idJugador)) {
    return res.status(400).json({ status: 'error', message: 'Revisa el ID del jugador.' });
  }
  if (config.zona && !/^\d{1,6}$/.test(zona)) {
    return res.status(400).json({ status: 'error', message: 'Falta la Zona ID del jugador.' });
  }

  const { intento, error } = await intentoDe(usuario, { ultimos5, juego, paquete, idJugador });
  if (error) return res.status(409).json({ status: 'error', message: error });
  if (intento.estado !== 'en_curso') {
    return res.status(200).json({ status: 'success', reintento: true, ...(intento.resultado || { estado: intento.estado }) });
  }
  const id_pedido = intento.id_pedido;

  const falla = async (message) => {
    const resultado = { status: 'error', estado: 'fallida', message, idPedido: id_pedido };
    await cerrarIntento(id_pedido, 'fallida', resultado);
    return res.status(200).json({ status: 'success', ...resultado });
  };

  // 1) El pago debe existir, estar libre y vigente (solo lectura).
  const ref = await consultarReferencia(ultimos5, juego);
  if (ref.estado !== 'libre') {
    const mensajes = {
      usada: '❌ Esa referencia ya fue usada en otra recarga; no se puede volver a usar.',
      en_proceso: '⏳ Otro pedido está usando esa referencia en este momento.',
      por_completar: '⏳ Ese pago quedó por completar: termina la diferencia desde la página de la tienda.',
      vencida: '⌛ Ese pago superó el plazo de 3 días; contacta soporte.',
      no_existe: '🔍 No encontramos esa referencia. Si acabas de pagar, espera un minuto e intenta de nuevo.',
      formato: '🔍 La referencia debe tener 5 dígitos.',
    };
    return falla(mensajes[ref.estado] || mensajes.no_existe);
  }

  // 2) Precio del servidor (nunca del navegador) y margen oficial.
  const catalogo = await catalogoDe(juego).catch(() => null);
  const item = (catalogo || []).find((p) => p.nombre === paquete);
  if (!item) return falla('Ese paquete ya no está disponible. Elige otro de la lista.');
  if (Number(ref.monto) < item.precio - MARGEN_BS) {
    return falla(`El pago (${formatearVES(ref.monto)} Bs) no alcanza para ${paquete} (${formatearVES(item.precio)} Bs). Elige un paquete más económico o completa la diferencia en la página.`);
  }

  // 3) ID: validador del juego cuando existe; si no, confirmación explícita del cliente.
  if (!config.sinId) {
    if (config.valida) {
      const modulo = await cargarJuego(juego);
      const vres = respuestaFalsa();
      await modulo.acciones.verificar({ method: 'POST', query: { juego }, headers: {}, body: { id: idJugador, ...(config.zona && { zona }) }, socket: {} }, vres).catch(() => {});
      const v = vres.cuerpo || {};
      if (!v.verificado || !v.valid) return falla(v.message || 'No pudimos confirmar ese ID. Revísalo dentro del juego.');
    } else if (config.confirma && b.confirmoId !== true) {
      return falla('Confirma que el ID está bien escrito antes de recargar.');
    }
  }

  // 4) Claim atómico: el mismo pagos_tomar de la tienda. Sin solicitud manual y sin espera.
  const pago = await tomarPago(ultimos5, id_pedido, juego, item.precio, { sinSolicitud: true, sinEspera: true });
  if (!pago.encontrado) return falla(pago.message || 'No se pudo tomar el pago.');

  // 5) La recarga REAL de la tienda, con el mismo idPedido (idempotente en Supabase y Central One).
  const cuerpo = { referencia: ultimos5, [config.campoPaquete]: paquete };
  if (!config.sinId) cuerpo[config.campoId] = idJugador;
  if (config.zona) cuerpo.zona = zona;
  if (config.confirma) cuerpo.confirmoIdNoVerificado = true;
  if (b.telefono) cuerpo.telefono = String(b.telefono).slice(0, 30);
  const reqJuego = {
    method: 'POST', query: { juego }, headers: {}, body: cuerpo, socket: {},
    idPedidoForzado: id_pedido, usuarioForzado: usuario, ipForzada: obtenerIp(req),
  };
  const resJuego = respuestaFalsa();
  const modulo = await cargarJuego(juego);
  await conHistorial(reqJuego, resJuego, juego, () => modulo.recargar(reqJuego, resJuego));
  const r = resJuego.cuerpo || {};

  let estado = 'fallida';
  if (r.status === 'success' && r.entrega !== 'en_camino' && !r.pendiente) estado = 'completada';
  else if (r.status === 'success' || r.pendiente || r.solicitudPago) estado = r.entrega === 'en_camino' ? 'en_proceso' : 'revision';
  const resultado = {
    status: r.status === 'success' ? 'success' : 'error',
    estado, message: r.message || (estado === 'completada' ? '¡Recarga completada!' : 'Tu pedido quedó registrado.'),
    code: r.code || null, idPedido: id_pedido, juego, paquete,
  };
  await cerrarIntento(id_pedido, estado, resultado);
  return res.status(200).json({ status: 'success', ...resultado });
}

/** GET/POST de estado de un intento (solo su cuenta): para sondear si la compra terminó. */
export async function chatEstado(usuario, idPedido) {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(String(idPedido || ''))) return null;
  const [fila] = (await leer('soporte_compras', { id_pedido: idPedido, usuario }, 'estado,resultado,juego,paquete,creado').catch(() => [])) || [];
  return fila || null;
}

export const juegosChat = () => Object.keys(JUEGOS);
export const nombreJuegoChat = (j) => JUEGOS[j]?.nombre || j;
export const configChat = (j) => JUEGOS[j] || null;
