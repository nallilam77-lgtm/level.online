// PAGOS EN SUPABASE (supabase/pagos.sql, desde 2026-11-14). La hoja "pagos" ya no se usa para cobrar.
// Cada macro de MacroDroid (Pago móvil, BDV a BDV, Transferencia de otros bancos) manda el pago aquí:
//   POST /api/juego?accion=pago_recibido
//   { "clave": "<MACRODROID_CLAVE_VERCEL>", "origen": "pago_movil"|"bdv"|"transferencia",
//     "telefono": "...", "referencia": "...", "monto": "1.560,00" }
// Sin la variable MACRODROID_CLAVE_VERCEL en Vercel no se acepta nada. Una referencia repetida (la misma
// notificación dos veces, o un reintento) no crea un segundo pago: responde "duplicado".
// Responde siempre rápido y con "success" en el texto cuando quedó guardado (MacroDroid puede reintentar si no).
import { timingSafeEqual } from 'node:crypto';
import { waitUntil } from '@vercel/functions';
import { supabaseActivo, guardar, leer, leerDonde, actualizar, rpc, esAdminToken } from './supabase.js';
import { limpiarMontoVES } from './recarga-comun.js';
import { tokenDe } from './historial.js';
import { cambiarPago } from './motor-pagos.js';
import { guardarPagoManual, buscarParaSoltar, pedirSoltar } from './pagos-manual.js';
import { registrarErrorRuntime } from './errores-runtime.js';

// USDT admite hasta 6 decimales (Binance Pay muestra micro-céntimos). No redondear a 2: se
// perdería el sufijo único que distingue dos órdenes del mismo precio.
function montoUSDT(texto) {
  let t = String(texto ?? '').trim().replace(/\s|USDT/ig, '');
  if (!t) return 0;
  if (t.includes(',') && t.includes('.')) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (t.includes(',')) t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1e6) / 1e6 : 0;
}
import { inicioDiaVE } from './fecha-ve.js';

// El pago que acaba de llegar es de un cliente que esperaba en "Revisar pagos": se le hace la recarga (en recargar.js,
// que tiene 180 s; aquí la función de MacroDroid solo tiene 30). Nunca lanza.
async function soltarSiEsperaban(ultimos5, base) {
  try {
    for (const p of await buscarParaSoltar(ultimos5)) {
      const ok = await pedirSoltar(base, p.id, p.referencia);
      console.info(`🤖 pago_recibido: …${ultimos5} era de alguien en Revisar pagos → ${ok ? 'se suelta solo' : 'no se pudo pedir (lo intenta el tic)'}`);
    }
  } catch (error) {
    console.error('⚠️ pago_recibido: no se pudo revisar si alguien lo esperaba:', error.message);
  }
}

// Actualiza vencimientos de 3 días sin borrar pagos ni huellas: la primera vez que llega un pago cada día
// en esta instancia, después de responder.
let ultimaLimpieza = '';
function limpiarSiToca() {
  const hoy = new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
  if (ultimaLimpieza === hoy) return;
  ultimaLimpieza = hoy;
  waitUntil(rpc('pagos_limpiar', {})
    .then((r) => console.info('🧹 pagos: limpieza del día', JSON.stringify(r)))
    .catch((error) => { ultimaLimpieza = ''; console.error('⚠️ pagos: no se pudo limpiar:', error.message); }));
  // De paso: las contraseñas de las tiendas manuales de más de 7 días se borran (supabase/manuales.sql)
  waitUntil(rpc('manuales_borrar_claves_viejas', {})
    .then((n) => { if (n) console.info(`🧹 manuales: ${n} contraseña(s) de más de 7 días borradas`); })
    .catch((error) => console.error('⚠️ manuales: no se pudieron borrar las contraseñas viejas:', error.message)));
}

const ORIGENES = new Set(['pago_movil', 'bdv', 'transferencia', 'binance_usdt']);

/**
 * Solicitud de "Revisar pagos" soltada (con o sin referencia completa) en los últimos 3 días, con
 * los mismos últimos 5 dígitos y un monto parecido (±1 Bs del que se soltó o del precio del paquete).
 * Es la que este pago cubre. null si no hay.
 */
async function pagoYaSoltado(referencia, monto) {
  const hoy = inicioDiaVE();
  // Sin referencia completa (nota "sin_ref") o CON ella (nota vacía): la notificación del banco puede traer la
  // referencia con otro formato (más o menos dígitos) que la que escribió el administrador, y no chocaría
  const filas = await leerDonde('pagos_solicitudes',
    `ultimos5=eq.${referencia.slice(-5)}&estado=eq.aprobado&or=(nota.eq.sin_ref,nota.is.null)&creado=gte.${hoy}&order=resuelto.asc`,
    'id,id_pedido,juego,monto,referencia,nota');
  for (const s of Array.isArray(filas) ? filas : []) {
    if (s.referencia === referencia) continue;   // la misma referencia: ya la frena la regla de la base
    const [soltado] = (await leer('pagos', { referencia: s.referencia }, 'monto')) || [];
    const montos = [Number(soltado?.monto), Number(s.monto)].filter((m) => m > 0);
    if (montos.some((m) => Math.abs(m - monto) <= 1)) return s;
  }
  return null;
}

function mismaClave(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

export async function pagoRecibido(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  const claveEsperada = String(process.env.MACRODROID_CLAVE_VERCEL || '').trim();
  if (!claveEsperada || !supabaseActivo()) {
    console.error('🚨 pago_recibido: falta MACRODROID_CLAVE_VERCEL o Supabase en Vercel');
    return res.status(503).json({ status: 'error', message: 'No configurado' });
  }
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  if (!mismaClave(String(b.clave || '').trim(), claveEsperada)) {
    console.error('⚠️ pago_recibido: clave incorrecta');
    return res.status(401).json({ status: 'error', message: 'No autorizado' });
  }

  // Binance: la macro manda el monto con la moneda ("1.05 USDT") o el texto completo de la notificación
  // en "texto". Si las variables de MacroDroid no se sustituyeron (quedan "[v=…]"), se rescata el monto
  // y la fecha del texto; sin fecha se usa la hora UTC de llegada como referencia (el match es por monto).
  const textoNot = String(b.texto ?? b.text ?? b.not_text ?? b.notification ?? b.mensaje ?? '');
  let montoCrudo = String(b.monto ?? '');
  if (/\[v=/.test(montoCrudo) && textoNot) {
    const mm = textoNot.match(/([0-9][0-9.,]*)\s*USDT/i);
    if (mm) montoCrudo = mm[1];
  }
  const esBinance = String(b.origen ?? '') === 'binance_usdt' || /usdt/i.test(montoCrudo) || /usdt/i.test(textoNot);
  let referencia = String(b.referencia ?? '').replace(/\D/g, '');
  if (esBinance && !/^\d{4,30}$/.test(referencia)) {
    referencia = String(b.fecha ?? '').replace(/\D/g, '');   // fecha/hora UTC de la notificación → 14 dígitos
  }
  if (esBinance && !/^\d{4,30}$/.test(referencia) && textoNot) {
    const fm = textoNot.match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/);
    if (fm) referencia = (fm[1] + fm[2]).replace(/\D/g, '');
  }
  if (esBinance && !/^\d{4,30}$/.test(referencia)) {
    referencia = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  }
  const montoTexto = montoCrudo.replace(/usdt/ig, '').trim().slice(0, 40);
  // USDT conserva hasta 6 decimales (micro-céntimos únicos); VES se redondea a 2.
  const monto = esBinance ? montoUSDT(montoTexto) : limpiarMontoVES(montoTexto);
  // Ya pasó la clave: toda respuesta dice lo que llegó, para verlo en las variables de MacroDroid
  const recibido = {
    referencia: String(b.referencia ?? '').slice(0, 60), monto: montoTexto,
    origen: String(b.origen ?? '').slice(0, 30), telefono: String(b.telefono ?? '').slice(0, 80),
    texto: textoNot.slice(0, 120),
  };
  const responder = (codigo, cuerpo) => res.status(codigo).json({ ...cuerpo, recibido });
  if (!(monto > 0) || !Number.isFinite(monto)) {
    console.error('⚠️ pago_recibido: MacroDroid envió un monto cero o no interpretable; el pago no se guardó.');
    registrarErrorRuntime({
      endpoint: 'api/pago_recibido',
      fase: 'parse_monto',
      categoria: 'recarga',
      codigoHttp: 400,
      mensaje: `MacroDroid envió un monto cero o no interpretable; texto original: ${montoTexto || 'vacío'}. El pago no se guardó.`,
    });
    return responder(400, { status: 'error', message: esBinance ? (/(\{not_text\}|\[v=|\{\{)/.test(textoNot + montoCrudo) ? 'La macro se ejecutó sin notificación real o el magic text no se sustituyó: prueba con una notificación real de Binance (no con "ejecutar ahora") e inserta el texto de la notificación con la varita de magic text en el campo "texto".' : 'La macro no envió un monto USDT interpretable: define la variable monto o manda el texto de la notificación en "texto".') : 'Monto inválido o cero' });
  }
  if (!/^\d{4,30}$/.test(referencia)) {
    console.error(`⚠️ pago_recibido: referencia inválida ("${recibido.referencia.slice(0, 40)}")`);
    return responder(400, { status: 'error', message: 'Referencia vacía o inválida' });
  }
  const origen = esBinance ? 'binance_usdt' : (ORIGENES.has(String(b.origen)) ? String(b.origen) : 'otro');

  try {
    const ya = await leer('pagos', { referencia }, 'id');
    if (Array.isArray(ya) && ya.length) return responder(200, { status: 'success', duplicado: true, message: 'Pago ya registrado' });
    // Los pagos usados se conservan; una huella histórica también evita que un aviso repetido los haga renacer.
    const usada = await leer('pagos_usados', { referencia }, 'referencia').catch(() => null);
    if (Array.isArray(usada) && usada.length) return responder(200, { status: 'success', duplicado: true, message: 'Pago ya usado' });
    // ¿Este pago ya se soltó a mano SIN la referencia completa (Revisar pagos, _lib/pagos-manual.js)? Entonces
    // llega ya usado: si quedara libre, el cliente podría recargar dos veces con el mismo pago. (Solo VES.)
    const cubierta = esBinance ? null : await pagoYaSoltado(referencia, monto).catch((error) => {
      console.error('⚠️ pago_recibido: no se pudo revisar los pagos soltados a mano:', error.message);
      return null;
    });
    // Sin "on_conflict": si dos avisos iguales llegan a la vez, el segundo choca con la regla de la base
    // (referencia única) y se toma como duplicado. Nunca se pisa un pago que ya existe.
    await guardar('pagos', {
      referencia, monto: Math.round(monto * 100) / 100, monto_texto: montoTexto || null,
      remitente: String(b.telefono ?? '').trim().slice(0, 80) || null, origen,
      moneda: esBinance ? 'USDT' : 'VES',
      ...(cubierta && { estado: 'usado', usado: new Date().toISOString(), id_pedido: cubierta.id_pedido, juego: cubierta.juego }),
    });
    if (cubierta) {
      await actualizar('pagos_solicitudes', `id=eq.${cubierta.id}`, { nota: 'llego_despues' })
        .catch((error) => console.error('⚠️ pago_recibido: no se pudo marcar la solicitud:', error.message));
      console.info(`💵 Pago …${referencia.slice(-5)} llegó después de soltarlo a mano: queda usado`);
      return responder(200, { status: 'success', message: 'Pago guardado (ya se había soltado a mano: queda usado)' });
    }
    console.info(`💵 Pago recibido en Supabase: …${referencia.slice(-5)} · ${monto} ${esBinance ? 'USDT' : 'Bs'} · ${origen}`);
    limpiarSiToca();
    if (esBinance) {
      // Binance: acredita el único intento pendiente con ese monto exacto (push).
      waitUntil(import('./binance.js').then((m) => m.alLlegarPago(referencia))
        .catch((error) => console.error('⚠️ binance: no se pudo auto-acreditar:', error.message)));
    } else {
      // ¿Alguien lo esperaba en "Revisar pagos"? Se le suelta solo (_lib/pagos-manual.js → soltarAutomatico)
      waitUntil(soltarSiEsperaban(referencia.slice(-5), `https://${String(req.headers['x-forwarded-host'] || req.headers.host || 'www.levelupstore.online')}`));
    }
    return responder(200, { status: 'success', message: 'Pago guardado en Supabase' });
  } catch (error) {
    if (/Supabase 409/.test(error.message)) return responder(200, { status: 'success', duplicado: true, message: 'Pago ya registrado' });
    console.error('⚠️ pago_recibido: no se pudo guardar:', error.message);
    return responder(503, { status: 'error', message: 'No se pudo guardar, reintenta' });
  }
}

/**
 * Panel admin → Pagos → "Agregar pago" (un pago que MacroDroid no anotó). POST /api/juego?accion=pago_manual
 * { referencia, monto, remitente?, nota? } con el token del administrador. Solo Supabase.
 */
export async function pagoManual(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const referencia = String(b.referencia ?? '').replace(/\D/g, '');
  const monto = limpiarMontoVES(String(b.monto ?? ''));
  if (!/^\d{6,30}$/.test(referencia)) return res.status(400).json({ status: 'error', message: 'Escribe la referencia completa (solo números).' });
  if (!(monto > 0)) return res.status(400).json({ status: 'error', message: 'Escribe el monto en Bs.' });
  const remitente = String(b.remitente ?? '').trim().slice(0, 80) || null;
  const nota = String(b.nota ?? '').trim().slice(0, 200) || null;

  // La regla de la base no deja repetir la referencia (ni una que ya se usó: pagos_usados)
  const r = await guardarPagoManual({ referencia, monto, remitente, nota });
  if (!r.ok) return res.status(r.codigo).json({ status: 'error', message: r.message });
  console.info(`💵 Pago agregado a mano: …${referencia.slice(-5)} · ${monto} Bs`);
  return res.status(200).json({ status: 'success' });
}

/** Panel admin → Pagos → "Limpiar ahora": la misma limpieza diaria. */
export async function limpiarPagos(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  try {
    return res.status(200).json({ status: 'success', ...(await rpc('pagos_limpiar', {})) });
  } catch (error) {
    return res.status(503).json({ status: 'error', message: 'No se pudo limpiar.' });
  }
}

/**
 * Panel admin → Pagos: "Marcar usado" (un pago que ya se usó a mano, p. ej. una recarga por WhatsApp) o
 * "Liberar" (un pago apartado o por completar que debe volver a estar libre). POST /api/juego?accion=pago_estado
 * { referencia, estado: "usado" | "verificado" } con el token del administrador.
 */
export async function pagoEstado(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const referencia = String(req.body?.referencia ?? '').replace(/\D/g, '');
  const estado = String(req.body?.estado ?? '');
  if (!/^\d{4,30}$/.test(referencia) || !['usado', 'verificado'].includes(estado)) {
    return res.status(400).json({ status: 'error', message: 'Datos inválidos.' });
  }
  try {
    const ok = estado === 'usado'
      ? await cambiarPago(referencia, 'usado')
      : (await cambiarPago(referencia, 'verificado', { soloSi: 'en_proceso' })) || (await cambiarPago(referencia, 'verificado', { soloSi: 'por_completar' }));
    if (!ok) return res.status(409).json({ status: 'error', message: estado === 'usado' ? 'No se pudo marcar (¿ya estaba usado?).' : 'Solo se libera un pago apartado o por completar.' });
    console.info(`💵 Pago …${referencia.slice(-5)} marcado ${estado} a mano desde el panel`);
    return res.status(200).json({ status: 'success' });
  } catch (error) {
    console.error('⚠️ pago_estado:', error.message);
    return res.status(503).json({ status: 'error', message: 'No se pudo cambiar. Intenta de nuevo.' });
  }
}
