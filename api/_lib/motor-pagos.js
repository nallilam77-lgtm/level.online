// MOTOR DE PAGOS: SOLO Supabase (supabase/pagos.sql). Desde 2026-11-14 la hoja "pagos" ya no tiene nada
// que ver con el cobro: las hojas solo anotan las ventas (libro diario).
// Las operaciones de cobro que Free Fire, Blood Strike y Mobile Legends le pedían a su Apps Script
// (verificar_pago, marcar_usado, bloquear_pedido, pago_por_completar, usar_complemento) se resuelven AQUÍ,
// con las mismas reglas y la MISMA respuesta que daba la hoja: el resto de cada tienda no cambia.
// llamarScript (_lib/externo.js) pregunta primero aquí (pagoEnSupabase). Roblox y las tiendas manuales usan
// tomarPago / cambiarPago directamente.
import { supabaseActivo, rpc } from './supabase.js';
import { AsyncLocalStorage } from 'node:async_hooks';

const ACCIONES = new Set(['verificar_pago', 'marcar_usado', 'bloquear_pedido', 'pago_por_completar', 'usar_complemento']);
// Se acepta hasta 1 Bs de menos (céntimos/redondeos del cliente) sin pedir completar (desde 2026-11-15; antes 0,50)
export const MARGEN_BS = 1;
// RECARGA RÁPIDA (desde 2026-12-01): hasta esta cantidad de Bs de MENOS se acepta en las ventas por WhatsApp
// del panel (_lib/recarga-rapida.js): el dueño decide asumir la diferencia. Va por un contexto AsyncLocalStorage
// en el que SOLO corre la recarga rápida del panel: el navegador nunca entra, así que la tienda de la página
// (y aprobar en "Revisar pagos") sigue con su margen de siempre (MARGEN_BS).
export const MARGEN_RAPIDA_BS = 50;
export const deficitTolerado = new AsyncLocalStorage();
export const margenActual = () => deficitTolerado.getStore() || MARGEN_BS;

// Los mismos mensajes que las hojas
export const MENSAJES_PAGO = {
  en_proceso: '⚠️ Otro cliente está procesando esta referencia en este momento.',
  vencido: '⌛ Este pago tiene más de 3 días: abre el chat de soporte con tu referencia y lo revisamos.',
  dia_anterior: '⏰ Ese pago está fuera del plazo de 3 días desde que llegó a Level Up. Contacta soporte si necesitas revisarlo.',
  por_completar: '⏳ Este pago no alcanzó y está esperando que completes la diferencia: usa el botón "Completar pago" de la tienda o abre el chat de soporte.',
  usado: '❌ Los últimos 6 dígitos coinciden con una referencia ya usada. No la vuelvas a enviar; si es otro pago, contacta soporte con la referencia completa.',
  no_existe: '🔍 Referencia no encontrada en el sistema. Si acabas de pagar, espera un minuto e intenta de nuevo.',
  formato: '🔍 La referencia debe tener exactamente 6 dígitos.',
  repetida: '❌ Referencia repetida: esa referencia ya está en otro pedido que estamos verificando. Si ese pedido es tuyo, espera: no hace falta enviarla otra vez.',
};

// Siempre Supabase. Sin sus variables en Vercel no se cobra nada (nunca se vuelve a la hoja).
export async function motorPagos() {
  if (!supabaseActivo()) throw new Error('Supabase no está configurado: no se puede cobrar (los pagos solo están en Supabase)');
  return 'supabase';
}

// Juego según el Apps Script al que iba la operación (solo los tres que cobran desde Vercel)
function juegoDelScript(url) {
  const u = String(url || '').trim();
  if (!u) return null;
  if (u === String(process.env.SCRIPT_RECARGAS_URL || '').trim()) return 'freefire';
  if (u === String(process.env.SCRIPT_BLOOD || '').trim()) return 'bloodstrike';
  if (u === String(process.env.SCRIPT_MLBB || '').trim()) return 'mobilelegends';
  return null;
}

async function llamar(funcion, args) {
  try {
    return await rpc(funcion, args);
  } catch (error) {
    throw new Error(`Supabase (pagos, ${funcion}): ${error.message}`);
  }
}

/**
 * Aparta un pago (últimos 6) para un pedido. { encontrado, referencia, monto, repetido } o { encontrado: false, message }.
 * precio: lo que cuesta el paquete (solo para la solicitud de pago a mano).
 */
// Espera corta (desde 2026-11-20): si la referencia todavía no está, se busca otra vez cada 4 s durante 20 s antes
// de mandar el pedido a "Revisar pagos" (la notificación del banco suele llegar segundos después del pago).
// Cabe en el tiempo de "verificar" de cada tienda (32 s de holgura en juegos/freefire.js). Repetir la misma
// referencia no dispara la alarma de "referencias al azar" (cuenta referencias distintas).
const ESPERA_PAGO_MS = 20_000;
const CADA_MS = 4_000;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

export async function tomarPago(ultimos5, idPedido, juego, precio = 0, { sinSolicitud = false, sinEspera = false } = {}) {
  const args = { p_ultimos5: String(ultimos5), p_id_pedido: String(idPedido), p_juego: juego };
  let r = await llamar('pagos_tomar', args);
  // sinEspera: el chat ya comprobó que la referencia existe; no espera la notificación 20 s.
  for (const hasta = Date.now() + ESPERA_PAGO_MS; !sinEspera && r?.motivo === 'no_existe' && Date.now() + CADA_MS <= hasta;) {
    await esperar(CADA_MS);
    r = await llamar('pagos_tomar', args);
  }
  if (r?.encontrado && r.repetido === false) console.info(`⏱️ pagos: …${ultimos5} llegó durante la espera corta (pedido ${idPedido})`);
  if (r?.encontrado) return { encontrado: true, referencia: String(r.referencia), monto: Number(r.monto) || 0, repetido: r.repetido === true };
  // sinSolicitud: la recarga asistida del chat NUNCA manda una referencia a "Revisar pagos";
  // si no está, se informa y no se compra (el flujo de la tienda no cambia).
  if (sinSolicitud) return { encontrado: false, motivo: r?.motivo, message: MENSAJES_PAGO[r?.motivo] || MENSAJES_PAGO.no_existe };
  // No llegó la notificación: con "Verificar a mano" encendido queda por aprobar en el panel (_lib/pagos-manual.js;
  // import dinámico: pagos-manual usa externo.js, que importa este archivo)
  // "usado" puede ser solo una coincidencia de sufijo con un pago viejo: también se deja revisar a mano.
  // La referencia completa decide después; reutilizar la misma queda bloqueado en solicitudResolver.
  if (['no_existe', 'usado'].includes(r?.motivo)) {
    const { crearSolicitud, MENSAJE_SOLICITUD, mensajeRechazada } = await import('./pagos-manual.js');
    const solicitud = await crearSolicitud(String(ultimos5), juego, precio, idPedido);
    if (solicitud?.fueraDePlazo) {
      return { encontrado: false, motivo: 'vencido', message: MENSAJES_PAGO.vencido };
    }
    // Ya se rechazó en "Revisar pagos": no se vuelve a anotar, el cliente ve el motivo
    if (solicitud?.rechazada) return { encontrado: false, motivo: 'rechazado', message: mensajeRechazada(solicitud.motivo) };
    // Ya hay otro pedido esperando con esa referencia: no se anota un segundo
    if (solicitud?.repetida) return { encontrado: false, motivo: 'repetida', message: MENSAJES_PAGO.repetida };
    if (solicitud) return { encontrado: false, motivo: 'por_aprobar', message: MENSAJE_SOLICITUD };
  }
  return { encontrado: false, motivo: r?.motivo, message: MENSAJES_PAGO[r?.motivo] || MENSAJES_PAGO.no_existe };
}

/** Cambia el estado de un pago (un pago usado ya no cambia nunca). */
export async function cambiarPago(referencia, nuevo, { soloSi = null, idPedido = null } = {}) {
  const ok = await llamar('pagos_cambiar', { p_referencia: String(referencia), p_nuevo: nuevo, p_solo_si: soloSi, p_id_pedido: idPedido });
  return ok === true;
}

export const guardarPorCompletar = (p) => llamar('pagos_guardar_por_completar', { p });
export async function completarPago(claveHash, ultimos5, idPedido, juego) {
  const r = await llamar('pagos_completar', { p_clave_hash: claveHash, p_ultimos5: String(ultimos5), p_id_pedido: String(idPedido), p_juego: juego });
  if (r?.valido && r.encontrado === false) return { ...r, message: MENSAJES_PAGO[r.motivo] || MENSAJES_PAGO.no_existe };
  return r;
}

/**
 * Lo llama llamarScript antes de ir al Apps Script. null = no es una operación de cobro o no es de FF/BS/ML
 * (sigue al Apps Script). Si no, la respuesta igual a la que daba el Apps Script.
 */
export async function pagoEnSupabase(url, cuerpo) {
  if (!cuerpo || !ACCIONES.has(cuerpo.accion)) return null;
  const juego = juegoDelScript(url);
  if (!juego) return null;
  await motorPagos();
  const idPedido = String(cuerpo.idPedido || '');

  switch (cuerpo.accion) {
    case 'verificar_pago': {
      const ultimos5 = String(cuerpo.referencia || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(ultimos5)) return { status: 'success', encontrado: false, message: MENSAJES_PAGO.formato };
      const p = await tomarPago(ultimos5, idPedido, juego, Number(cuerpo.monto) || 0);
      if (!p.encontrado) return { status: 'success', encontrado: false, message: p.message };
      const precio = Number(cuerpo.monto) || 0;
      return { status: 'success', encontrado: true, referencia: p.referencia, montoPagado: p.monto, telefono: '',
        insuficiente: p.monto < precio - margenActual(), repetido: p.repetido };
    }
    case 'marcar_usado':
      return { status: 'success', cambiado: await cambiarPago(cuerpo.referencia, 'usado', { idPedido: idPedido || null }) };
    case 'bloquear_pedido': {
      // Puede traer varias ("ref1 + ref2": un pago completado): todas quedan usadas
      const referencia = await llamar('pagos_usar_del_pedido', { p_id_pedido: idPedido });
      return { status: 'success', referencia: String(referencia || '') };
    }
    case 'pago_por_completar':
      return guardarPorCompletar({
        idPedido, referencia: cuerpo.referencia, claveHash: cuerpo.claveHash, precio: Number(cuerpo.precio) || 0,
        pagado: Number(cuerpo.pagado) || 0, juego,
        datos: { idJugador: String(cuerpo.idJugador || ''), ...(cuerpo.zona !== undefined && { zona: String(cuerpo.zona) }),
          paquete: String(cuerpo.paquete || ''), codigoDescuento: String(cuerpo.codigoDescuento || ''),
          comprobante: String(cuerpo.comprobante || ''), telefono: String(cuerpo.telefono || '') },
      });
    case 'usar_complemento':
      return completarPago(String(cuerpo.claveHash || ''), String(cuerpo.referencia || ''), idPedido, juego);
    default:
      return null;
  }
}
