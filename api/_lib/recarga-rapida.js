// RECARGA RÁPIDA (desde 2026-11-30): ventas por WhatsApp (o por teléfono) con los MISMOS pagos que cobra la
// página. Va en recargar.js por sus 180 s (la recarga corre por el camino NORMAL). Solo el administrador
// (esAdminToken: el token de Google de admin.html). Dos pasos, cada uno en una llamada:
//   paso "buscar":   { referencia } (los últimos 5 del cliente o la completa) → cómo está ese pago ANTES de
//                    tocar nada: libre en "pagos", usado (pagos / pagos_usados), una solicitud pendiente en
//                    "Revisar pagos" o recargas ya hechas con esos 5 dígitos (las 4 revisiones de
//                    COMMON_MISTAKES #20). No cambia nada: solo informa.
//   paso "recargar": { referencia, juego, id, zona?, paquete } → vuelve a comprobar TODO en el servidor y repite
//                    la recarga por el camino normal (conHistorial + juego.recargar, idPedido nuevo): la tienda
//                    toma el pago con pagos_tomar (skip locked: si la página se lo lleva en el mismo instante,
//                    solo una de las dos lo consigue), valida el ID, compra en Central One y guarda el pedido
//                    (en "recargas", sin sesión: el cliente lo ve en "Consulta tus últimas recargas" con su ID).
//                    Si algo falla, queda en Revisión como cualquier recarga: nunca se pierde ni se repite.
// Fase 1: Free Fire, Blood Strike y Mobile Legends (las automáticas de Central One). Roblox y las manuales no.
import { randomUUID } from 'node:crypto';
import { supabaseActivo, leer, leerDonde, esAdminToken } from './supabase.js';
import { tokenDe, conHistorial } from './historial.js';
import { limpiarMontoVES, formatearVES } from './recarga-comun.js';
import { MARGEN_BS } from './motor-pagos.js';

const JUEGOS = { freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends' };
const DIAS = 3;
const desde = () => new Date(Date.now() - DIAS * 864e5).toISOString();

// Respuesta falsa para correr el paso de precios y la recarga aquí mismo (igual que pagos-manual.js)
function respuestaFalsa() {
  const r = { statusCode: 200, cuerpo: null, headersSent: false };
  r.status = (codigo) => { r.statusCode = codigo; return r; };
  r.json = (cuerpo) => { r.cuerpo = cuerpo; r.headersSent = true; return r; };
  r.send = r.json;
  r.setHeader = () => r;
  r.end = () => { r.headersSent = true; return r; };
  return r;
}

export async function recargaRapida(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'Supabase no está disponible. Intenta de nuevo.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  try {
    return String(b.paso) === 'recargar' ? await recargar(res, b) : await buscar(res, b);
  } catch (error) {
    console.error('⚠️ recarga rápida:', error.message);
    return res.status(503).json({ status: 'error', message: 'No se pudo completar. Intenta de nuevo.' });
  }
}

/** Paso 1: cómo está el pago con esos dígitos. Solo lectura. */
async function buscar(res, b) {
  const escrita = String(b.referencia ?? '').replace(/\D/g, '');
  if (!/^\d{5,30}$/.test(escrita)) return res.status(400).json({ status: 'error', message: 'Escribe los últimos 5 dígitos de la referencia (o la completa).' });
  const cinco = escrita.slice(-5);
  const dias = desde();
  const columnas = 'referencia,monto,remitente,estado,recibido,juego';
  // SIEMPRE por los últimos 5 (regla 16: el banco y MacroDroid no siempre escriben la referencia igual).
  // El que se usaría es el más reciente libre, el mismo que aparta pagos_tomar.
  const pagos = (await leerDonde('pagos', `referencia=like.*${cinco}&recibido=gt.${dias}&order=recibido.desc`, columnas).catch(() => [])) || [];
  // Las huellas de la limpieza diaria también cuentan (un pago usado y borrado no renace)
  const usados = (await leerDonde('pagos_usados', `referencia=like.*${cinco}&usado=gt.${new Date(Date.now() - 30 * 864e5).toISOString()}&order=usado.desc`, 'referencia,usado').catch(() => [])) || [];
  const [pendiente] = (await leerDonde('pagos_solicitudes', `ultimos5=eq.${cinco}&estado=eq.pendiente&order=creado.asc&limit=1`, 'id,juego,paquete,monto,creado').catch(() => [])) || [];
  const hechas = (await leerDonde('recargas', `referencia=eq.${cinco}&creado=gt.${dias}&order=creado.desc`, 'cuenta,paquete,estado,creado').catch(() => [])) || [];
  const libre = pagos.find((p) => p.estado === 'verificado') || null;
  return res.status(200).json({ status: 'success', referencia: escrita, ultimos5: cinco, libre, pagos, usados, pendiente: pendiente || null, hechas });
}

/** Paso 2: la recarga, por el camino normal de la tienda (que toma el pago). */
async function recargar(res, b) {
  const juego = String(b.juego || '');
  if (!JUEGOS[juego]) return res.status(400).json({ status: 'error', message: 'Elige Free Fire, Blood Strike o Mobile Legends.' });
  const id = String(b.id ?? '').replace(/\D/g, '');
  const zona = String(b.zona ?? '').replace(/\D/g, '');
  if (!/^\d{5,15}$/.test(id)) return res.status(400).json({ status: 'error', message: 'Escribe el ID del jugador (solo números).' });
  if (juego === 'mobilelegends' && !/^\d{1,6}$/.test(zona)) return res.status(400).json({ status: 'error', message: 'Escribe la Zona ID del jugador (el número entre paréntesis).' });
  const paquete = String(b.paquete ?? '').trim().slice(0, 100);
  if (!paquete) return res.status(400).json({ status: 'error', message: 'Elige el paquete de la lista.' });
  const escrita = String(b.referencia ?? '').replace(/\D/g, '');
  if (!/^\d{5,30}$/.test(escrita)) return res.status(400).json({ status: 'error', message: 'Falta la referencia del pago.' });
  const cinco = escrita.slice(-5);
  const dias = desde();

  // Las 4 revisiones de COMMON_MISTAKES #20, otra vez EN EL SERVIDOR (en el panel se mostraron, pero el
  // tiempo pasó: el pago pudo usarse entre el buscar y este paso)
  const [pendiente] = (await leerDonde('pagos_solicitudes', `ultimos5=eq.${cinco}&estado=eq.pendiente&limit=1`, 'id,paquete').catch(() => [])) || [];
  if (pendiente) return res.status(409).json({ status: 'error', message: `Esa referencia está esperando en "Revisar pagos" (${pendiente.paquete || 'pedido pendiente'}): apruébala ahí, no la recargues por aquí.` });
  const [llego] = (await leerDonde('pagos', `referencia=like.*${cinco}&recibido=gt.${dias}&order=recibido.desc`, 'referencia,estado,monto').catch(() => [])) || [];
  if (!llego) return res.status(409).json({ status: 'error', message: 'Ese pago ya no está (se borra al día siguiente de usarse). Vuelve a buscarlo.' });
  if (llego.estado !== 'verificado') return res.status(409).json({ status: 'error', message: `El pago ${llego.referencia} ya no está libre (está "${llego.estado}"): no se puede usar otra vez.` });
  // Si el administrador escribió la referencia completa, tiene que ser exactamente ese pago
  if (escrita.length >= 6 && llego.referencia !== escrita) {
    return res.status(409).json({ status: 'error', message: `Con esos dígitos está libre el pago ${llego.referencia} (${formatearVES(Number(llego.monto))} Bs). Si es el mismo, búscalo por su referencia completa y vuelve a intentar; si es otro, revisa los dígitos.` });
  }
  const [usado] = (await leerDonde('pagos_usados', `referencia=like.*${cinco}&usado=gt.${dias}`, 'referencia').catch(() => [])) || [];
  if (usado) return res.status(409).json({ status: 'error', message: `En los últimos 3 días ya se usó un pago que termina en ${cinco} (${usado.referencia}): casi seguro el cliente ya recargó con él.` });
  const [hecha] = (await leerDonde('recargas', `referencia=eq.${cinco}&estado=in.(completado,en_proceso)&creado=gt.${dias}`, 'cuenta,paquete').catch(() => [])) || [];
  if (hecha) return res.status(409).json({ status: 'error', message: `Ya hay una recarga con esa referencia (${hecha.paquete}, ${hecha.cuenta}): si es el mismo pago, ya se entregó.` });

  // Precio del paquete: el MISMO catálogo que ve la tienda (precios de Supabase). Nunca un precio del panel.
  const { cargarJuego } = await import('./juegos/index.js');
  const modulo = await cargarJuego(juego);
  if (!modulo) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
  const precios = respuestaFalsa();
  await modulo.acciones.precios({ method: 'GET', query: { juego }, headers: {}, body: {}, socket: {} }, precios);
  const catalogo = precios.cuerpo?.catalogo || [];
  if (!catalogo.length) return res.status(503).json({ status: 'error', message: 'No se pudo leer el catálogo de precios. Intenta de nuevo.' });
  const item = catalogo.find((p) => String(p.diamantes || p.paquete || '').trim() === paquete);
  if (!item) return res.status(400).json({ status: 'error', message: 'Ese paquete ya no está en el catálogo: elige otra vez de la lista.' });
  const precio = limpiarMontoVES(item.precio);
  if (!(precio > 0)) return res.status(400).json({ status: 'error', message: 'Ese paquete no tiene precio: revísalo en Precios del panel.' });
  if (Number(llego.monto) < precio - MARGEN_BS) {
    return res.status(409).json({ status: 'error', message: `El pago (${formatearVES(Number(llego.monto))} Bs) no alcanza para ${paquete} (${formatearVES(precio)} Bs): elige un paquete de su monto.` });
  }

  // La recarga, por el camino normal: idPedido nuevo, sin sesión (venta por WhatsApp), con límites fuera
  // (el administrador ya comprobó el pago) y dentro de conHistorial (la fila de "recargas" se guarda sola).
  const idPedido = randomUUID();
  const body = { id, ...(juego === 'mobilelegends' && zona ? { zona } : {}), paquete, referencia: cinco };
  const req2 = { method: 'POST', query: { juego }, headers: {}, body, socket: {},
    idPedidoForzado: idPedido, usuarioForzado: null, ipForzada: 'venta-ws' };
  const salida = respuestaFalsa();
  const { sinLimites } = await import('./limitador.js');
  let fallo = null;
  try {
    await sinLimites.run(true, () => conHistorial(req2, salida, juego, () => modulo.recargar(req2, salida)));
  } catch (error) {
    fallo = error.message;
    console.error('🚨 recarga rápida: falló la recarga:', error.message);
  }
  const cuerpo = salida.cuerpo || {};
  const exito = !fallo && cuerpo.status === 'success';
  // Si la tienda no llegó a tomar el pago, sigue libre (se puede repetir); si lo tomó, la tienda ya anotó
  // el pedido como siempre (bloqueado, incompleto, en espera de stock…) y Revisión se encarga.
  const libre = !exito && ((await leer('pagos', { referencia: llego.referencia }, 'estado').catch(() => [])) || [])[0]?.estado === 'verificado';
  const texto = fallo
    ? `⚠️ La recarga dio un error inesperado. El pago quedó ${libre ? 'LIBRE: puedes repetir con otro paquete' : 'apartado: revisa el pedido en Revisión'}.`
    : cuerpo.status === 'success'
      ? (cuerpo.entrega === 'en_camino' ? '✅ Recarga pedida a Central One: va en camino y se confirma sola en unos minutos.' : '✅ Recarga hecha.')
      : cuerpo.insuficiente
        ? '⚠️ El pago no alcanzó (el precio cambió de justo): el pago quedó "Por completar". Cobra la diferencia y usa "Completar pago" del cliente, o revisa el pedido.'
        : `⚠️ La recarga no salió: ${String(cuerpo.message || 'sin detalle').slice(0, 200)} Revisa el pedido en Revisión.`;
  console.info(`⚡ recarga rápida: ${JUEGOS[juego]} · ${paquete} · ID ${id} con ${llego.referencia} → ${exito ? 'ok' : `no salió (${fallo || cuerpo.message || cuerpo.status || '?'})`}`);
  return res.status(200).json({ status: 'success', recarga: texto, ok: exito });
}
