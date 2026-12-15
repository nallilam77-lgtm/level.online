// BINANCE PAY (USDT) POR MONTO ÚNICO (2026-12-09). La macro de MacroDroid manda solo el monto
// (api/_lib/pagos.js, origen binance_usdt). Aquí la tienda reserva un monto único con céntimos
// (supabase/binance_usdt.sql), el cliente paga ese monto EXACTO y al tocar "Ya pagué" (o al llegar
// el pago) se hace match exacto y se entrega por el camino anti-doble-entrega de Revisión.
// El dinero nunca lo decide el navegador ni la IA: el monto y el precio salen del servidor.
import { supabaseActivo, leer, leerDonde, actualizar, guardar, rpc, usuarioDelToken } from './supabase.js';
import { tokenDe, conHistorial } from './historial.js';
import { anotarRecarga } from './fidelidad.js';
import { cambiarPago } from './motor-pagos.js';
import { rehacerNucleo } from './revision.js';
import { obtenerIp, permitirUso } from './limitador.js';
import { formatearVES, limpiarMontoVES } from './recarga-comun.js';
import { cargarJuego } from './juegos/index.js';
import { aplicarDescuentoARecarga, registrarUsoDescuento, normalizarCodigoDescuento } from './descuentos.js';
import { paqueteRetirado } from './catalogo-filtros.js';

// Juegos que aceptan USDT. `auto:true` = se entrega solo por el camino de Revisión (Central One con
// Idempotency-Key). El resto asegura el pago (usado) y deja la recarga en revisión para completarla
// a mano: nunca se auto-entrega un juego que no tiene camino anti-doble-entrega probado.
const JUEGOS = {
  freefire: { nombre: 'Free Fire', auto: true, llave: () => process.env.freefire_nuevo, idRegex: /^\d{5,15}$/ },
  bloodstrike: { nombre: 'Blood Strike', auto: true, llave: () => process.env.blood_nuevo, idRegex: /^\d{5,15}$/ },
  mobilelegends: { nombre: 'Mobile Legends', auto: true, llave: () => process.env.mlbb_nuevo || process.env.blood_nuevo, zona: true, idRegex: /^\d{3,15}$/ },
  roblox: { nombre: 'Roblox', idRegex: /^[A-Za-z0-9_]{2,30}$/ },
  giftcards: { nombre: 'Gift Cards', sinId: true },
  fcmobile: { nombre: 'FC Mobile', idRegex: /^\d{3,15}$/ },
  codmobile: { nombre: 'COD Mobile', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  clashroyale: { nombre: 'Clash Royale', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  arenabreakout: { nombre: 'Arena Breakout', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  arenabreakoutinfinite: { nombre: 'Arena Breakout Infinite', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  pubgmobile: { nombre: 'PUBG Mobile', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  honorofkings: { nombre: 'Honor of Kings', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  monsterhunteroutlanders: { nombre: 'Monster Hunter Outlanders', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  farlight: { nombre: 'Farlight 84', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  marvelrivals: { nombre: 'Marvel Rivals', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
  lordsmobile: { nombre: 'Lords Mobile', idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
};
// Solo se bloquean intentos nuevos de las tiendas manuales retiradas. JUEGOS conserva sus entradas
// porque los intentos antiguos todavía deben poder consultarse y entregarse.
const JUEGOS_MANUALES_RETIRADOS = new Set(['fcmobile', 'codmobile', 'clashroyale']);
const UUID = /^[0-9a-f-]{36}$/i;

function respuestaFalsa() {
  const r = { statusCode: 200, cuerpo: null, headersSent: false };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (c) => { r.cuerpo = c; r.headersSent = true; return r; };
  r.send = r.json; r.setHeader = () => r; r.end = () => { r.headersSent = true; return r; };
  return r;
}

export async function configBinance() {
  const [a, b] = await Promise.all([
    leer('configuracion', { clave: 'binance_pay_id' }, 'valor').catch(() => []),
    leer('configuracion', { clave: 'binance_tasa_usdt' }, 'valor').catch(() => []),
  ]);
  const payId = String(a?.[0]?.valor ?? '').trim();
  const tasa = Number(b?.[0]?.valor);
  return { payId, tasa: Number.isFinite(tasa) && tasa > 0 ? tasa : null };
}

// Interruptor público: con usdt_activo=false los clientes no ven ni pueden usar USDT (aunque haya
// Pay ID y tasa). Sirve para pausar el método sin perder la configuración.
async function usdtHabilitado() {
  const [f] = (await leer('configuracion', { clave: 'usdt_activo' }, 'valor').catch(() => [])) || [];
  return f?.valor !== false;
}

// Catálogo del juego con precio Bs y costo USD (para la ganancia USDT). precios_de cubre las tiendas
// Central One; Roblox/Gift Cards y el resto salen de su propio módulo de precios (con stock).
async function catalogoDe(juego) {
  const filas = await rpc('precios_de', { p_juego: juego }).catch(() => []);
  let lista = (Array.isArray(filas) ? filas : []).map((f) => ({
    nombre: String(f.paquete).trim(), precio: Number(f.precio) || limpiarMontoVES(f.precio),
    costo: Number(f.costo_usd) || 0, stock: f.en_stock !== false && f.stock !== 'agotado' && !f.agotado,
  }));
  if (!lista.length) {
    const mod = await cargarJuego(juego);
    if (!mod) return [];
    const r = respuestaFalsa();
    await mod.acciones.precios({ method: 'GET', query: { juego }, headers: {}, body: {}, socket: {} }, r).catch(() => {});
    const c = r.cuerpo || {};
    if (juego === 'roblox' || juego === 'giftcards') {
      const pr = c.precios || {}; const st = c.stock || {};
      lista = Object.keys(pr).filter((n) => st[n] !== 'agotado').map((n) => ({ nombre: n, precio: limpiarMontoVES(pr[n]), costo: 0, stock: true }));
    } else {
      lista = (c.catalogo || []).map((p) => ({ nombre: String(p.diamantes || p.paquete || p.producto || '').trim(), precio: limpiarMontoVES(p.precio), costo: Number(p.costo_usd) || 0, stock: !p.agotado && p.en_stock !== false }));
    }
  }
  return lista.filter((p) => p.nombre && p.precio > 0);
}

async function precioBs(juego, paquete) {
  const f = (await catalogoDe(juego)).find((x) => x.nombre === String(paquete).trim());
  return f ? f.precio : 0;
}

async function intentoDe(usuario, idPedido) {
  if (!UUID.test(String(idPedido || ''))) return null;
  const [f] = (await leer('binance_intentos', { id_pedido: idPedido, usuario }, '*').catch(() => [])) || [];
  if (!f) return null;
  if (f.estado === 'pendiente' && Date.parse(f.vence) < Date.now()) {
    await actualizar('binance_intentos', `id_pedido=eq.${encodeURIComponent(idPedido)}&estado=eq.pendiente`, { estado: 'vencida', actualizado: new Date().toISOString() }).catch(() => {});
    f.estado = 'vencida';
  }
  return f;
}

/** Reserva un monto único y devuelve los datos para pagar (Pay ID + monto exacto + cuenta regresiva). */
export async function crearIntento(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  if (paqueteRetirado(String(req.body?.juego || ''), String(req.body?.paquete || ''))) {
    return res.status(410).json({ status: 'error', message: 'Ese paquete ya no está disponible.' });
  }
  const juegoRetirado = String(req.body?.juego || '');
  if (JUEGOS_MANUALES_RETIRADOS.has(juegoRetirado)) {
    return res.status(410).json({ status: 'error', message: 'Las recargas de este juego ya no están disponibles.' });
  }
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'No disponible ahora.' });
  const usuario = await usuarioDelToken(tokenDe(req));
  if (!usuario) return res.status(401).json({ status: 'error', message: 'Entra con tu cuenta para pagar con Binance.' });
  const espera = await permitirUso(`binance:${usuario}`);
  if (espera > 0) return res.status(429).json({ status: 'error', message: `Espera ${espera} minutos.` });
  const b = req.body || {};
  const juego = String(b.juego || '');
  const cfgJ = JUEGOS[juego];
  if (!cfgJ) return res.status(400).json({ status: 'error', message: 'Ese juego no acepta USDT.' });
  const paquete = String(b.paquete || '').trim();
  const id = String(b.id || '').trim();
  const zona = String(b.zona || '').trim();
  if (!paquete) return res.status(400).json({ status: 'error', message: 'Falta el paquete.' });
  if (!cfgJ.sinId && !(cfgJ.idRegex || /^\d{3,15}$/).test(id)) return res.status(400).json({ status: 'error', message: 'Revisa el ID del jugador.' });
  if (cfgJ.zona && !/^\d{1,6}$/.test(zona)) return res.status(400).json({ status: 'error', message: 'Falta la Zona ID.' });
  const { payId, tasa } = await configBinance();
  if (!payId || !tasa) return res.status(503).json({ status: 'error', message: 'Binance no está configurado todavía (falta Pay ID o tasa en Ajustes).' });
  if (!(await usdtHabilitado())) return res.status(503).json({ status: 'error', message: 'El pago con USDT está temporalmente desactivado. Vuelve pronto.' });
  const precio = await precioBs(juego, paquete);
  if (!(precio > 0)) return res.status(400).json({ status: 'error', message: 'Ese paquete no está disponible.' });
  // Código de descuento opcional: el servidor recalcula el precio (el navegador nunca lo decide).
  const d = await aplicarDescuentoARecarga(b.codigoDescuento, precio);
  if (d.error) return res.status(d.error.codigo).json(d.error.cuerpo);
  const precioFinal = d.precio;
  // El monto USDT de venta = costo × (1 + ganancia USDT). Si no hay costo, se deriva del precio Bs.
  let base = await precioUsdt(juego, paquete);
  if (!(base > 0)) {
    // Sin costo USD: el USDT debe coincidir con el precio que la página muestra (Bs × factor),
    // no con Bs/tasa a secas (que cobraría de más respecto a lo mostrado).
    const { factor } = await factorUsdt();
    base = factor ? precio * factor : precio / tasa;
  }
  if (d.desc && precio > 0) base = Math.round(base * (precioFinal / precio) * 100) / 100;
  const r = await rpc('binance_reservar', { p_usuario: usuario, p_juego: juego, p_paquete: paquete, p_id_jugador: id, p_zona: zona, p_base: base });
  if (r?.status !== 'success') return res.status(409).json({ status: 'error', message: r?.message || 'No se pudo reservar el monto.' });
  const codigo = normalizarCodigoDescuento(b.codigoDescuento);
  if (d.desc && codigo) {
    await actualizar('binance_intentos', `id_pedido=eq.${encodeURIComponent(r.id_pedido)}`, { codigo_descuento: codigo }).catch(() => {});
  }
  return res.status(200).json({ status: 'success', idPedido: r.id_pedido, monto: Number(r.monto_usdt), payId, vence: r.vence, precioBs: precioFinal, juego });
}

/** Estado del intento (el cliente sondea tras "Ya pagué"). */
export async function estadoIntento(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const usuario = await usuarioDelToken(tokenDe(req));
  if (!usuario) return res.status(401).json({ status: 'error', message: 'Entra con tu cuenta.' });
  const f = await intentoDe(usuario, String(req.body?.idPedido || req.query?.idPedido || ''));
  if (!f) return res.status(404).json({ status: 'error', message: 'No existe ese pedido.' });
  return res.status(200).json({ status: 'success', estado: f.estado, resultado: f.resultado, monto: Number(f.monto_usdt), vence: f.vence });
}

/** Match exacto + entrega. Lo llaman "Ya pagué" (pull) y la llegada del pago (push). */
async function entregar(intento, pago) {
  const id = intento.id_pedido;
  const juego = intento.juego;
  // Claim atómico por referencia EXACTA (no por últimos 5: evita llevarse un pago de Pago Móvil).
  const claim = await cambiarPago(pago.referencia, 'en_proceso', { soloSi: 'verificado', idPedido: id });
  if (!claim) return { status: 'error', message: 'Ese pago ya lo tomó otro pedido.' };
  // El dinero queda asegurado ANTES de entregar: ante cualquier duda después, queda usado + revisión.
  await cambiarPago(pago.referencia, 'usado', { idPedido: id });
  const cuenta = JUEGOS[juego].zona ? `ID ${intento.id_jugador} (${intento.zona})` : `ID ${intento.id_jugador}`;
  const row = {
    id_pedido: id, usuario: intento.usuario, juego, cuenta, id_jugador: intento.id_jugador,
    ...(intento.zona ? { zona: intento.zona } : {}), paquete: intento.paquete, precio: Number(intento.precio_bs),
    referencia: String(pago.referencia).slice(-5), estado: 'en_revision',
    nota_admin: `🟡 Binance USDT ${Number(intento.monto_usdt)} (pago …${String(pago.referencia).slice(-5)})`.slice(0, 500),
    creado: new Date().toISOString(), actualizado: new Date().toISOString(),
  };
  await guardar('recargas', row, 'id_pedido').catch((e) => console.error('⚠️ binance: no se pudo crear el pedido:', e.message));
  // El código de descuento queda usado con este pedido (el pago ya está asegurado).
  if (intento.codigo_descuento) {
    try { await registrarUsoDescuento({ codigo: intento.codigo_descuento, montoCobrado: Number(intento.precio_bs), idPedido: id, idJugador: intento.id_jugador, juego }); } catch (e) { /* secundario */ }
  }
  // Juegos sin camino de entrega automática probado: el pago queda asegurado (usado) y la recarga
  // en revisión para que el administrador la complete a mano. Nunca se auto-entrega a ciegas.
  if (!JUEGOS[juego].auto) {
    const manual = {
      status: 'success', estado: 'revision',
      message: '✅ Pago recibido. Tu recarga quedó registrada y la completamos manualmente en breve; revisa su estado aquí.',
      idPedido: id,
    };
    await actualizar('binance_intentos', `id_pedido=eq.${encodeURIComponent(id)}`, {
      estado: 'revision', pago_referencia: pago.referencia, resultado: manual, actualizado: new Date().toISOString(),
    }).catch(() => {});
    return manual;
  }
  const reqF = { method: 'POST', query: { juego }, headers: {}, body: {}, socket: {}, idPedidoForzado: id, usuarioForzado: intento.usuario, ipForzada: 'binance' };
  const resF = respuestaFalsa();
  let cuerpo = {};
  try {
    await conHistorial(reqF, resF, juego, async () => {
      try { anotarRecarga({ juego, cuenta, paquete: intento.paquete, idPedido: id, precio: Number(intento.precio_bs), precioLista: Number(intento.precio_bs) }); } catch (e) { /* fidelidad es secundaria */ }
      const r = respuestaFalsa();
      await rehacerNucleo({ idPedido: id, recarga: row, apiKey: String(JUEGOS[juego].llave() || ''), limiteMs: 150000 }, r);
      cuerpo = r.cuerpo || {};
      resF.status(cuerpo.status === 'success' ? 200 : 202).json({ status: cuerpo.status === 'success' ? 'success' : 'error', entrega: 'en_camino', message: cuerpo.message });
    });
  } catch (e) {
    cuerpo = { status: 'error', message: e.message };
  }
  const ok = cuerpo.status === 'success';
  const resultado = {
    status: ok ? 'success' : 'error',
    estado: ok ? 'en_proceso' : 'revision',
    message: ok ? '✅ Pago recibido. Tu recarga va en camino y se confirma sola en unos minutos.' : `⚠️ El pago quedó registrado pero la recarga necesita revisión: ${String(cuerpo.message || '').slice(0, 160)}`,
    idPedido: id,
  };
  await actualizar('binance_intentos', `id_pedido=eq.${encodeURIComponent(id)}`, {
    estado: resultado.estado, pago_referencia: pago.referencia, resultado, actualizado: new Date().toISOString(),
  }).catch(() => {});
  return resultado;
}

async function buscarPagoExacto(intento) {
  const filas = await leerDonde('pagos',
    `moneda=eq.USDT&origen=eq.binance_usdt&estado=eq.verificado&monto=eq.${Number(intento.monto_usdt)}&recibido=gte.${encodeURIComponent(intento.creado)}&order=recibido.desc&limit=5`,
    'referencia,monto,recibido,estado').catch(() => []);
  const lista = Array.isArray(filas) ? filas : [];
  return lista.length === 1 ? lista[0] : null;   // más de uno con el mismo monto: no se auto-acredita
}

/** "Ya pagué": intenta el match ahora. */
export async function yaPague(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const usuario = await usuarioDelToken(tokenDe(req));
  if (!usuario) return res.status(401).json({ status: 'error', message: 'Entra con tu cuenta.' });
  const f = await intentoDe(usuario, String(req.body?.idPedido || ''));
  if (!f) return res.status(404).json({ status: 'error', message: 'No existe ese pedido.' });
  if (f.estado !== 'pendiente') return res.status(200).json({ status: 'success', estado: f.estado, resultado: f.resultado });
  const pago = await buscarPagoExacto(f);
  if (!pago) return res.status(200).json({ status: 'success', estado: 'pendiente', message: 'Aún no vemos el pago. Sigue esperando; revisamos cada poco.' });
  const r = await entregar(f, pago);
  return res.status(200).json({ status: 'success', ...r });
}

/** Push: al registrar la macro un pago Binance, acredita el único intento pendiente con ese monto. */
export async function alLlegarPago(referencia) {
  const [pago] = (await leer('pagos', { referencia }, 'referencia,monto,recibido,estado,moneda,origen').catch(() => [])) || [];
  if (!pago || pago.moneda !== 'USDT' || pago.origen !== 'binance_usdt' || pago.estado !== 'verificado') return;
  const intentos = await leerDonde('binance_intentos',
    `estado=eq.pendiente&monto_usdt=eq.${Number(pago.monto)}&creado=lte.${encodeURIComponent(pago.recibido)}&vence=gte.${encodeURIComponent(pago.recibido)}&limit=5`,
    '*').catch(() => []);
  const lista = Array.isArray(intentos) ? intentos : [];
  if (lista.length !== 1) return;   // cero o varios: lo decide el administrador
  await entregar(lista[0], pago);
}

export const juegosBinance = () => Object.keys(JUEGOS);

/** Config pública para que la tienda muestre el botón y convierta precios a USDT. */
/** Factor Bs→USDT: el precio Bs lleva la ganancia Bs y la tasa Bs/USD; el USDT lleva la ganancia USDT. */
async function factorUsdt() {
  const [g, t, gb] = await Promise.all([
    leer('configuracion', { clave: 'ganancia_usdt' }, 'valor').catch(() => []),
    leer('configuracion', { clave: 'tasa_usd' }, 'valor').catch(() => []),
    leer('configuracion', { clave: 'ganancia_pct' }, 'valor').catch(() => []),
  ]);
  const gananciaUsdt = Number(g?.[0]?.valor ?? 4);
  const tasaUsd = Number(t?.[0]?.valor);
  const gananciaBs = Number(gb?.[0]?.valor);
  const factor = Number.isFinite(tasaUsd) && tasaUsd > 0 && Number.isFinite(gananciaBs)
    ? (1 + gananciaUsdt / 100) / (tasaUsd * (1 + gananciaBs / 100)) : null;
  return { gananciaUsdt, factor };
}

export async function configPublica(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!supabaseActivo()) return res.status(200).json({ status: 'success', activo: false });
  const { payId, tasa } = await configBinance();
  const { gananciaUsdt, factor } = await factorUsdt();
  const habilitado = await usdtHabilitado();
  return res.status(200).json({ status: 'success', activo: Boolean(payId && tasa) && habilitado, payId, tasa, gananciaUsdt, factor });
}

/** Precio de venta en USDT de un paquete = costo_usd × (1 + ganancia_usdt%). Sin costo → 0 (se deriva del Bs). */
export async function precioUsdt(juego, paquete) {
  const f = (await catalogoDe(juego)).find((x) => x.nombre === String(paquete).trim());
  if (!f || !(f.costo > 0)) return 0;
  const g = await leer('configuracion', { clave: 'ganancia_usdt' }, 'valor').catch(() => []);
  const gan = Number(g?.[0]?.valor ?? 4);
  return Math.round(f.costo * (1 + gan / 100) * 100) / 100;
}
