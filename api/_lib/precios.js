// PRECIOS EN SUPABASE (supabase/precios.sql, desde 2026-11-14).
//
// 1. LA TIENDA COBRA CON SUPABASE (Free Fire, Blood Strike y Mobile Legends; Roblox en juegos/roblox.js):
//    conPreciosSupabase(juego, datosDeLaHoja) cambia el catálogo de la hoja por el de Supabase (precios_de):
//    solo los paquetes activos, con precio y con stock en Central One. De la hoja solo queda lo demás
//    (version del script, etc.). Si Supabase no responde, se usa el catálogo de la hoja tal cual.
//    Cada paquete lleva precioCobro: lo que se cobra (precio_cobro: si Central One cambió el costo hace
//    menos de 30 min, el menor de los dos precios). sinProducto de cada juego lo quita antes de ir al navegador.
// 2. COPIA DEL CATÁLOGO DE CENTRAL ONE (centralone_catalogo): costo y stock de cada producto.
//    - Botón "🔄 Traer productos de Central One" del panel (traerProductos, solo administrador):
//      POST /api/juego?juego=<freefire|bloodstrike|mobilelegends|roblox>&accion=traer_productos
//    - Sola: si al abrir una tienda la copia tiene más de 15 min, se renueva después de responder
//      (Central One pide no leer el catálogo en cada visita: 15 min por juego y por instancia).
import { waitUntil } from '@vercel/functions';
import { pedirJSON, conCache } from './externo.js';
import { supabaseActivo, guardar, actualizar, rpc, leer, esAdminToken } from './supabase.js';
import { tokenDe } from './historial.js';
import { formatearVES } from './recarga-comun.js';
import { llaveJuegosNuevos } from './centralone.js';

const URL_CATALOGO = 'https://portal.centraloneglobal.com/api/v1/catalog';
const UUID = /^[0-9a-f-]{36}$/;
const RENOVAR_CADA_MS = 15 * 60_000;

// Llave de Central One de cada juego (las mismas variables que usa cada tienda)
const LLAVES = {
  freefire: () => process.env.freefire_nuevo,
  bloodstrike: () => process.env.blood_nuevo,
  mobilelegends: () => process.env.mlbb_nuevo || process.env.blood_nuevo,
  roblox: () => process.env.roblox_nuevo,
  robloxid: () => process.env.roblox_nuevo,
  tiktok: llaveJuegosNuevos,
  giftcards: () => process.env.roblox_nuevo,
  arenabreakout: llaveJuegosNuevos,
  arenabreakoutinfinite: llaveJuegosNuevos,
  pubgmobile: llaveJuegosNuevos,
  honorofkings: llaveJuegosNuevos,
  monsterhunteroutlanders: llaveJuegosNuevos,
  farlight: llaveJuegosNuevos,
  marvelrivals: llaveJuegosNuevos,
  lordsmobile: llaveJuegosNuevos,
};

// ¿El producto es de este juego? Por la familia de Central One (nunca por el SKU)
const sinAcentos = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const DEL_JUEGO = {
  // Free Fire: solo LATAM (la región de Venezuela; los de BR, ID, EU… no sirven para cuentas de aquí)
  freefire: (p) => sinAcentos(p.product_family_name).includes('freefire') && String(p.region || p.market || '').trim().toUpperCase() === 'LATAM',
  bloodstrike: (p) => sinAcentos(p.product_family_name).includes('bloodstrike'),
  // Solo la familia normal (igual que esFamiliaNormalML de apps-script/mobilelegends.gs)
  mobilelegends: (p) => sinAcentos(p.product_family_name).replace(/bangbang$/, '') === 'mobilelegends',
  roblox: (p) => sinAcentos(p.product_family_name).includes('roblox'),
  // Roblox por ID: solo los productos directos al usuario (requires_target). Los códigos gift card
  // siguen en la tienda roblox de siempre.
  robloxid: (p) => sinAcentos(p.product_family_name).includes('roblox') && p.requires_target === true,
  // TikTok: solo códigos de región Indonesia (ID); el resto de regiones no se vende.
  tiktok: (p) => sinAcentos(p.product_family_name).includes('tiktok')
    && /^(ID|indonesia)$/i.test(String(p.region || p.market || '').trim()),
  // Gift Cards: todas las tarjetas de regalo de EE. UU. y GLOBAL (sin destino: requires_target false).
  // Las de juegos (Roblox, Free Fire...) se excluyen: se venden en su propia tienda. El administrador elige cuáles vender.
  giftcards: (p) => !p.requires_target
    && ['US', 'GLOBAL'].includes(String(p.region || p.market || '').trim().toUpperCase())
    && !/roblox|freefire|bloodstrike|mobilelegends|bangbang|fcmobile|codmobile|clashroyale|callofduty/.test(sinAcentos(`${p.product_family_name} ${p.name}`)),
  arenabreakout: (p) => /arena\s*breakout(?!\s*infinite)/i.test(String(p.product_family_name || '')),
  arenabreakoutinfinite: (p) => /arena\s*breakout\s*infinite/i.test(String(p.product_family_name || '')),
  pubgmobile: (p) => /pubg\s*mobile/i.test(String(p.product_family_name || '')),
  honorofkings: (p) => /honor\s*of\s*kings/i.test(String(p.product_family_name || '')),
  monsterhunteroutlanders: (p) => /monster\s*hunter\s*outlanders/i.test(String(p.product_family_name || ''))
    && String(p.region || p.market || '').trim().toUpperCase() === 'LATAM',
  farlight: (p) => /farlight\s*84/i.test(String(p.product_family_name || '')),
  marvelrivals: (p) => /marvel\s*rivals/i.test(String(p.product_family_name || '')),
  lordsmobile: (p) => /lords\s*mobile/i.test(String(p.product_family_name || '')),
};

const corto = (t, max) => String(t ?? '').slice(0, max);

/** Lee el catálogo de Central One del juego y lo guarda en centralone_catalogo. { total, conStock } */
export async function actualizarCatalogo(juego) {
  const llave = String(LLAVES[juego]?.() || '').trim();
  if (!llave) throw new Error('falta la llave de Central One de este juego en Vercel');
  const datos = await pedirJSON(URL_CATALOGO, {
    metodo: 'GET', cabeceras: { Authorization: `Bearer ${llave}` }, tiempoMs: 12000, reintentos: 1, reintentarTrasTimeout: true,
  });
  if (!Array.isArray(datos?.items)) throw new Error('catálogo sin items');

  const ahora = new Date().toISOString();
  const filas = datos.items.filter((p) => UUID.test(String(p?.product_id || '')) && DEL_JUEGO[juego](p)).map((p) => {
    const costo = Number(p.reseller_price);
    return {
      producto: p.product_id, juego,
      nombre: corto(p.name, 120), familia: corto(p.product_family_name, 80), region: corto(p.region || p.market, 20),
      // Central One manda 4 decimales como texto: se guardan tal cual (numeric(12,4))
      costo_usd: Number.isFinite(costo) && costo >= 0 ? String(p.reseller_price) : null,
      en_stock: p.in_stock === true && p.status !== 'inactive',
      stock: Number.isInteger(p.available_stock) ? p.available_stock : null,
      precio_desde: p.price_updated_at || null,
      visto: ahora,
    };
  });
  if (filas.length) await guardar('centralone_catalogo', filas, 'producto');
  // Roblox por ID: los paquetes se crean solos desde el catálogo (precio = costo × (1 + 5%)).
  if (juego === 'robloxid') {
    await rpc('robloxid_autopaquetes', {}).catch((e) => console.error('⚠️ robloxid: no se pudieron autocrear paquetes:', e.message));
  }
  // TikTok Indonesia: igual, paquetes automáticos desde el catálogo (solo región ID).
  if (juego === 'tiktok') {
    await rpc('tiktok_autopaquetes', {}).catch((e) => console.error('⚠️ tiktok: no se pudieron autocrear paquetes:', e.message));
  }
  // Lo que antes era de este juego y ya no entra (no está en Central One o es de otra región): sin stock y
  // sin juego, así sale de la lista "sin vender" del panel. No se borra: un paquete puede seguir unido a él.
  const ids = filas.map((f) => f.producto);
  await actualizar('centralone_catalogo', `juego=eq.${juego}${ids.length ? `&producto=not.in.(${ids.join(',')})` : ''}`,
    { en_stock: false, visto: ahora, juego: null });
  return { total: filas.length, conStock: filas.filter((f) => f.en_stock).length };
}

export async function traerProductos(req, res, juego) {
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!Object.hasOwn(LLAVES, juego)) return res.status(400).json({ status: 'error', message: 'Este juego no usa Central One.' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'Supabase no está configurado.' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  try {
    const r = await actualizarCatalogo(juego);
    ultimaRenovacion.set(juego, Date.now());
    return res.status(200).json({ status: 'success', ...r });
  } catch (error) {
    console.error(`⚠️ precios: no se pudo traer el catálogo de Central One (${juego}):`, error.message);
    return res.status(503).json({ status: 'error', message: 'Central One no respondió o no se pudo guardar. Intenta de nuevo en un minuto.' });
  }
}

// Renovación sola de la copia del catálogo (después de responder; nunca frena a nadie)
const ultimaRenovacion = new Map();
function renovarSiHaceFalta(juego, filas) {
  const ahora = Date.now();
  if (ahora - (ultimaRenovacion.get(juego) || 0) < RENOVAR_CADA_MS) return;
  const vistos = filas.filter((f) => f.producto && f.visto).map((f) => Date.parse(f.visto));
  if (vistos.length && ahora - Math.max(...vistos) < RENOVAR_CADA_MS) return;
  ultimaRenovacion.set(juego, ahora);
  waitUntil(actualizarCatalogo(juego)
    .then((r) => console.info(`🔄 catálogo de Central One (${juego}) renovado solo: ${r.total} productos, ${r.conStock} con stock`))
    .catch((error) => console.error(`⚠️ catálogo de Central One (${juego}) no se pudo renovar:`, error.message)));
}

// Paquetes de un juego en Supabase (30 s en memoria)
async function paquetesDe(juego) {
  const { datos } = await conCache(`precios:supabase:${juego}`, () => rpc('precios_de', { p_juego: juego }),
    { frescoMs: 30_000, respaldoMs: 10 * 60_000, esValido: Array.isArray });
  return datos;
}

/**
 * datos de la hoja ({ status, catalogo: [{ diamantes, precio, producto }], version, … }) con el catálogo
 * de Supabase en vez del de la hoja. Sin Supabase (o si falla), los datos de la hoja tal cual.
 */
// Free Fire, Blood Strike y Mobile Legends: los precios salen SOLO de Supabase (desde 2026-11-14 la hoja de precios ya
// no se lee). "version" es la del Apps Script instalado (.gs v3): la tienda la usa para el cierre en "finalizados".
// Sin Supabase o sin paquetes a la venta: error (la tienda dice que no pudo leer los precios), nunca la hoja.
const VERSION_SCRIPT = { freefire: 3, bloodstrike: 3, mobilelegends: 3 };
export async function preciosSoloSupabase(juego) {
  const datos = await conPreciosSupabase(juego, { status: 'success', catalogo: [], version: VERSION_SCRIPT[juego] });
  if (datos.origenPrecios !== 'supabase') throw new Error(`Supabase no dio precios de ${juego}`);
  return datos;
}

export async function conPreciosSupabase(juego, datos) {
  if (!supabaseActivo() || !Object.hasOwn(LLAVES, juego)) return datos;
  let filas;
  try {
    filas = await paquetesDe(juego);
  } catch (error) {
    console.error(`⚠️ precios: Supabase no respondió (${juego}), se usan los precios de la hoja:`, error.message);
    return datos;
  }
  renovarSiHaceFalta(juego, filas);
  // Lo que la hoja trae de cada paquete (otros campos que la tienda pueda usar), por nombre
  const deLaHoja = new Map((Array.isArray(datos?.catalogo) ? datos.catalogo : []).map((p) => [String(p.diamantes ?? '').trim(), p]));
  // Stock contado (tokens Evo; _lib/esperas.js): se muestran aunque se agoten ("Agotado") y con "Quedan X".
  // Lo demás, como siempre: sin stock no sale.
  // Por ahora solo Free Fire (su página sabe mostrar "Quedan X" / "Agotado" y su compra deja el pedido en espera)
  const { quedanDe: quedanFila } = await import('./esperas.js');
  // Pausado en el panel (supabase/pausar.sql): en Free Fire se ve "Agotado" aunque haya stock; en los demás no sale
  const quedanDe = (f) => (juego !== 'freefire' ? null : f.pausado ? 0 : quedanFila(f));
  const catalogo = filas
    .filter((f) => f.activo && Number(f.precio) > 0 && (juego === 'freefire' || !f.pausado) && (f.en_stock || quedanDe(f) !== null))
    .map((f) => ({
      ...(deLaHoja.get(String(f.paquete).trim()) || {}),
      diamantes: f.paquete,
      // La tienda compartida de juegos nuevos valida estado, cantidad y stock antes de mostrarlo.
      activo: f.activo,
      cantidad: Number(f.cantidad) || 1,
      en_stock: f.en_stock,
      precio: formatearVES(Number(f.precio)),
      // Metadatos de compra; las tiendas actuales los quitan antes de responder al navegador.
      precioCobro: Number(f.precio_cobro) > 0 ? Number(f.precio_cobro) : Number(f.precio),
      // "2x<id>" = dos pedidos de ese producto (como la fila 3 de la hoja de Free Fire)
      producto: f.producto ? (f.cantidad > 1 ? `${f.cantidad}x${f.producto}` : f.producto) : '',
      ...(f.seccion && { seccion: f.seccion }),
      ...(quedanDe(f) !== null && { limitado: true, quedan: quedanDe(f), ...(quedanDe(f) <= 0 && { agotado: true }) }),
      ...(f.pausado && { pausado: true }),
    }));
  // Supabase sin paquetes de este juego: mejor la hoja que una tienda vacía
  if (!catalogo.length) {
    console.error(`⚠️ precios: Supabase no tiene paquetes a la venta de ${juego}; se usan los de la hoja`);
    return datos;
  }
  return { ...datos, catalogo, secciones: await seccionesDe(juego), origenPrecios: 'supabase' };
}

// Secciones del juego en orden (título; el % de ganancia no sale de aquí). 5 min en memoria.
async function seccionesDe(juego) {
  try {
    const { datos } = await conCache(`secciones:${juego}`, async () => {
      const filas = await leer('precios_secciones', { juego }, 'clave,titulo,orden');
      return (Array.isArray(filas) ? filas : []).sort((a, b) => a.orden - b.orden).map(({ clave, titulo }) => ({ clave, titulo }));
    }, { frescoMs: 5 * 60_000, respaldoMs: 60 * 60_000, esValido: Array.isArray });
    return datos;
  } catch (error) {
    return [];
  }
}

// =========================================================================
// SALDO DE CENTRAL ONE (panel admin → Resumen). GET /api/juego?accion=saldo_centralone con el token del
// administrador. Cada llave de Vercel puede ser de la misma cuenta o de otra: se pregunta una vez por llave
// distinta y se dice qué tiendas la usan. Necesita el permiso balance:read en la llave (si no, lo avisa).
// =========================================================================
const NOMBRES = {
  freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox', giftcards: 'Gift Cards',
  arenabreakout: 'Arena Breakout', arenabreakoutinfinite: 'Arena Breakout Infinite', pubgmobile: 'PUBG Mobile',
  honorofkings: 'Honor of Kings', monsterhunteroutlanders: 'Monster Hunter Outlanders', farlight: 'Farlight 84',
  marvelrivals: 'Marvel Rivals', lordsmobile: 'Lords Mobile',
};

export async function saldoCentralOne(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  res.setHeader('Cache-Control', 'no-store');
  const porLlave = new Map();
  for (const juego of Object.keys(LLAVES)) {
    const llave = String(LLAVES[juego]() || '').trim();
    if (!llave) continue;
    if (!porLlave.has(llave)) porLlave.set(llave, []);
    porLlave.get(llave).push(NOMBRES[juego]);
  }
  const cuentas = await Promise.all([...porLlave.entries()].map(async ([llave, juegos]) => {
    try {
      const r = await fetch('https://portal.centraloneglobal.com/api/v1/balance', {
        headers: { Authorization: `Bearer ${llave}` }, signal: AbortSignal.timeout(8000),
      });
      const d = await r.json().catch(() => ({}));
      if (r.status === 403) return { juegos, error: 'Esta llave no tiene el permiso balance:read (márcalo en el portal de Central One o crea una llave con él).' };
      if (!r.ok) return { juegos, error: `Central One respondió ${r.status}.` };
      const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
      return { juegos, disponible: num(d.available_balance), retenido: num(d.held_balance), total: num(d.total_balance), moneda: String(d.currency || 'USD') };
    } catch (error) {
      return { juegos, error: 'Central One no respondió.' };
    }
  }));
  return res.status(200).json({ status: 'success', cuentas });
}
