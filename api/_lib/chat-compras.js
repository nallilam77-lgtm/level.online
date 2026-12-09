// CONSULTA DE REFERENCIAS PARA EL CHAT DE SOPORTE (2026-12-08, recortado 2026-12-09).
// El chat YA NO procesa recargas (decisión del dueño): chat_comprar quedó cerrado con 403 y el
// flujo asistido (intento en soporte_compras + claim + recarga) se eliminó. Aquí queda solo la
// consulta de SOLO LECTURA de una referencia (últimos 5) y el estado de pedidos del chat.
// El dinero nunca lo decide el navegador ni la IA: esta capa solo informa.
import { supabaseActivo, leer, leerDonde } from './supabase.js';
import { cargarJuego } from './juegos/index.js';
import { MARGEN_BS } from './motor-pagos.js';
import { limpiarMontoVES } from './recarga-comun.js';

// Juegos que el chat puede consultar (los manuales piden contraseña: se hacen en la página).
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

/** POST /api/recargar?accion=chat_comprar — cerrado: el chat no procesa recargas. */
export async function chatComprar(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(403).json({ status: 'error', message: 'El chat no procesa recargas. Haz la recarga desde la página del juego.' });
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
