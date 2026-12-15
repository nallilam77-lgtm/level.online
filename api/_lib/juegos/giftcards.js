// GIFT CARDS: paquetes/precios en Supabase (juego "giftcards"), stock en centralone_catalogo.
// Usa la misma llave roblox_nuevo de Central One (misma cuenta, con codes:read). No pide usuario/ID:
// el código se compra en Central One y se entrega en la página o al administrador en la recarga rápida.
// El pedido queda en "recargas" con el código; las fichas y el descuento de cliente fiel usan la cuenta de Level Up.
// Secciones por marca (precios_secciones): steam, xbox, gamepass, itunes, googleplay, disney.
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { obtenerIp, minutosBloqueado, registrarFallo } from '../limitador.js';
import { conCache, cabecerasCachePrecios, ErrorExterno } from '../externo.js';
import { PAQUETE_VALIDO, telefonoCliente } from '../validacion.js';
import { crearAccionDescuento, aplicarDescuentoARecarga, registrarUsoDescuento, precioConDescuento } from '../descuentos.js';
import { porcentajePremio, anotarRecarga, crearAccionFidelidad, conDestacados } from '../fidelidad.js';
import { formatearVES } from '../recarga-comun.js';
import { datosParaPedido, crearPedidoCentralOne, esperarCodigo } from '../centralone.js';
import { supabaseActivo, rpc, leer } from '../supabase.js';
import { notaParaHistorial, pedidoDeEntrega } from '../historial.js';
import { MARGEN_BS, motorPagos, tomarPago, cambiarPago, guardarPorCompletar, completarPago, margenActual } from '../motor-pagos.js';
import { paqueteRetirado } from '../catalogo-filtros.js';

const MENSAJE_SIN_CONFIGURAR = 'La tienda de Gift Cards no está disponible en este momento. Intenta más tarde.';
// Compra en Central One: todo cabe en maxDuration de api/recargar.js (180 s): la espera del código termina a
// los 150 s de empezar la compra. La compra solo se repite con la MISMA Idempotency-Key (el idPedido gft-…).
const LIMITE_COMPRA_API_MS = 150000;
const TIEMPO_PEDIDO_CENTRALONE_MS = 30000;
const PRODUCTO_VALIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const llaveGift = () => (process.env.roblox_nuevo || '').trim();   // la misma llave de Roblox (misma cuenta de Central One)
// Completar un pago insuficiente: la clave que recibe el cliente (Supabase solo guarda su huella SHA-256)
const CLAVE_COMPLEMENTO = /^[A-Za-z0-9_-]{32,64}$/;
const huella = (texto) => createHash('sha256').update(String(texto)).digest('hex');

// CORS: solo tu dominio (igual que vercel.json)
function cabecerasCors(res) {
  res.setHeader('Access-Control-Allow-Origin', 'https://levelupstore.online');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// Paquetes de Gift Cards en Supabase (tabla "precios", juego "giftcards"). 30 s en memoria (y la copia
// anterior hasta 10 min si Supabase no responde). Lanza si no hay nada.
async function paquetesSupabase() {
  if (!supabaseActivo()) throw new ErrorExterno('Supabase no está configurado');
  const { datos } = await conCache('precios:giftcards:supabase', () => rpc('precios_de', { p_juego: 'giftcards' }),
    { frescoMs: 30_000, respaldoMs: 10 * 60_000, esValido: Array.isArray });
  return datos.filter((f) => {
    if (!f.activo || f.pausado) return false;
    const cantidad = Number(f.cantidad) || 1;
    if (!PRODUCTO_VALIDO.test(String(f.producto || ''))) return false;
    if (cantidad === 1) return true;
    console.error(`Gift Cards: ${f.paquete} tiene cantidad ${cantidad}; se oculta hasta corregirlo a 1 (se entrega un código por paquete).`);
    return false;
  });
}

// =========================================================================
// ACCIONES DE api/juego.js
// =========================================================================

async function precios(req, res) {
  cabecerasCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  }
  try {
    const filas = await paquetesSupabase();
    cabecerasCachePrecios(res);
    // Sin stock no se vende; el product_id de Central One nunca va al navegador.
    // "diamantes" (y "producto") llevan el nombre del paquete: la ⚡ Recarga rápida del panel lee
    // "catalogo" con esos campos y las demás tiendas usan el mismo nombre de campo.
    const catalogo = filas
      .filter((f) => f.activo && Number(f.precio) > 0 && !f.pausado && f.en_stock
        && !paqueteRetirado('giftcards', `${f.seccion || ''} ${f.paquete || ''}`))
      .map((f) => ({ diamantes: f.paquete, producto: f.paquete, precio: formatearVES(Number(f.precio)), ...(f.seccion && { seccion: f.seccion }) }));
    if (!catalogo.length) throw new ErrorExterno('sin paquetes a la venta');
    // Secciones por marca (steam, xbox, gamepass, itunes, googleplay, disney): precios_secciones
    let secciones = [];
    try {
      const { datos } = await conCache('secciones:giftcards', async () => {
        const filas = await leer('precios_secciones', { juego: 'giftcards' }, 'clave,titulo,orden');
        return (Array.isArray(filas) ? filas : []).sort((a, b) => a.orden - b.orden).map(({ clave, titulo }) => ({ clave, titulo }));
      }, { frescoMs: 5 * 60_000, respaldoMs: 60 * 60_000, esValido: Array.isArray });
      secciones = datos.filter((s) => s.clave !== 'itunes');
    } catch (error) { /* sin secciones: la página muestra una sola lista */ }
    return res.status(200).json({ status: 'success', catalogo, ...(secciones.length && { secciones }) });
  } catch (error) {
    console.error('Error al obtener precios de Gift Cards:', error.message);
    return res.status(503).json({ status: 'error', message: 'Error interno de conexión con el servidor.' });
  }
}

// Catálogo en lista (para la acción "descuento"): igual que precios, con las etiquetas de destacados
async function catalogoGiftcards() {
  const filas = await paquetesSupabase();
  return conDestacados('giftcards', filas
    .filter((f) => f.activo && Number(f.precio) > 0 && !f.pausado && f.en_stock
      && !paqueteRetirado('giftcards', `${f.seccion || ''} ${f.paquete || ''}`))
    .map((f) => ({
      diamantes: f.paquete,
      producto: f.paquete,
      precio: formatearVES(Number(f.precio_cobro) > 0 ? Number(f.precio_cobro) : Number(f.precio)),
      ...(f.seccion && { seccion: f.seccion }),
    })));
}

export const acciones = {
  precios,
  descuento: crearAccionDescuento('Gift Cards', catalogoGiftcards),
  fidelidad: crearAccionFidelidad('giftcards', catalogoGiftcards),
};

// Solo los campos que usa la página.
// clave: la del pago por completar; solo se devuelve si el pedido quedó guardado "por completar".
function respuestaCompra(data, clave) {
  if (data?.status === 'success') {
    return { status: 'success', code: String(data.code ?? ''), message: String(data.message || '¡Código comprado con éxito!') };
  }
  return {
    status: 'error',
    message: String(data?.message || 'No pudimos completar la compra. Intenta de nuevo.'),
    ...(data?.insuficiente && { insuficiente: true, montoPagado: Number(data.montoPagado) || 0, precioOficial: Number(data.precioOficial) || 0 }),
    ...(data?.insuficiente && data.porCompletar && clave && {
      tokenComplemento: clave, faltante: Number(data.falta) || 0, horasParaCompletar: Number(data.horas) || 48,
    }),
    ...(data?.agotado && { agotado: true }),
    ...(data?.complementoInvalido && { complementoInvalido: true }),
  };
}

// =========================================================================
// COMPRA (api/recargar.js)
// =========================================================================

export async function recargar(req, res) {
  const inicio = Date.now();
  cabecerasCors(res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ status: 'error', message: 'Método no permitido. Usa POST.' });
  }

  // Segunda (o tercera...) referencia de un pago que no alcanzó
  if (req.body?.tokenComplemento !== undefined) return completarCompra(req, res, inicio);

  const { referencia, producto } = req.body || {};
  try {
    if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: MENSAJE_SIN_CONFIGURAR });

    // Una gift card no va a ninguna cuenta: solo la referencia (6 dígitos) y el paquete
    if (!/^\d{6}$/.test(String(referencia)) || !PAQUETE_VALIDO.test(String(producto || ''))) {
      return res.status(400).json({ status: 'error', message: 'Datos con formato inválido. Revisa los 6 dígitos de tu referencia y el paquete.' });
    }

    // ¿Esta IP acumula demasiados fallos? (sin ID de jugador: solo la IP, con su margen por el CGNAT)
    const clavesLimite = [`ip:${obtenerIp(req)}`];
    const minutosEspera = await minutosBloqueado(clavesLimite);
    if (minutosEspera > 0) {
      return res.status(429).json({ status: 'error', message: `Demasiados intentos fallidos. Espera ${minutosEspera} minutos para volver a intentar.` });
    }

    // El paquete tiene que existir y estar a la venta; el precio sale del servidor
    let datosPrecios;
    try {
      datosPrecios = await paquetesSupabase();
    } catch (error) {
      console.error('Gift Cards: no se pudieron leer los paquetes:', error.message);
      return res.status(503).json({ status: 'error', message: 'Fallo técnico momentáneo: tu pago no se usó. Intenta de nuevo en un minuto.' });
    }
    const fila = datosPrecios.find((f) => String(f.paquete).trim() === String(producto).trim());
    if (!fila || paqueteRetirado('giftcards', `${fila.seccion || ''} ${fila.paquete || ''}`)) {
      return res.status(410).json({ status: 'error', message: 'Ese paquete ya no está disponible. Recarga la página.' });
    }
    const precioLista = Number(fila.precio);
    const precioCobro = Number(fila.precio_cobro) > 0 ? Number(fila.precio_cobro) : precioLista;
    const respaldo = { producto: fila.producto, enStock: fila.en_stock };

    // El descuento/premio mostrado usa el precio_cobro protegido que se valida también en el pago.
    let desc = null;
    let montoACobrar = precioCobro;
    let premio = 0;
    if (req.body?.codigoDescuento) {
      // Código de descuento (opcional): se valida de nuevo aquí, antes de tocar el pago
      const descuento = await aplicarDescuentoARecarga(req.body.codigoDescuento, precioCobro);
      if (descuento.error) return res.status(descuento.error.codigo).json(descuento.error.cuerpo);
      ({ desc, precio: montoACobrar } = descuento);
    } else {
      premio = await porcentajePremio({ juego: 'giftcards', firma: req.body?.premioFidelidad });
      if (premio) montoACobrar = precioConDescuento(precioCobro, { tipo: 'porcentaje', valor: premio });
    }

    const idPedido = req.idPedidoForzado || `gft-${randomUUID()}`;   // forzado: recarga rápida del panel
    // Si el pago no alcanza, el pedido queda "por completar" con la huella de esta clave (la clave solo la
    // recibe el cliente, y solo si se guardó)
    const clave = randomBytes(24).toString('base64url');
    const telefono = telefonoCliente(req.body?.telefono);
    await motorPagos();
    const data = await compraConSupabase({ idPedido, referencia: String(referencia), paquete: String(producto),
      precio: montoACobrar, claveHash: huella(clave), codigoDescuento: desc?.codigo || '', telefono, respaldo, inicio });

    // Pago encontrado (entregado o insuficiente): suma la compra a la cuenta y consume el premio que el cliente vio.
    if (data?.status === 'success' || data?.insuficiente || data?.pendiente) {
      anotarRecarga({ juego: 'giftcards', cuenta: telefono || 'Gift card', paquete: String(producto), idPedido, premio, precioLista, precio: montoACobrar });
    }

    // Una compra rechazada (pago no encontrado, ya usado...) cuenta como intento fallido. No cuentan: lo que
    // falló de nuestro lado (sinCulpa) ni el pago insuficiente (el pago existe, solo falta completarlo).
    if (data?.status !== 'success' && !data?.insuficiente && !data?.sinCulpa) await registrarFallo(clavesLimite);

    // Entregado con código: el uso y la comisión los cuenta Supabase (recarga "completado")
    if (data?.status === 'success' && desc) {
      await registrarUsoDescuento({ codigo: desc.codigo, montoCobrado: montoACobrar, idPedido, idJugador: telefono || 'gift card', juego: 'Gift Cards' });
    }

    return res.status(data?.pendiente ? 202 : 200).json(respuestaCompra(data, clave));
  } catch (error) {
    console.error('Error en la compra de Gift Cards:', error.message);
    return res.status(error.name === 'ErrorExterno' ? 503 : 500).json({ status: 'error', message: 'Error interno de conexión con el servidor.' });
  }
}

/**
 * Completar un pago insuficiente: POST { tokenComplemento, referencia (últimos 6 del nuevo pago) }.
 * El paquete y el precio salen de "pagos_por_completar" (el navegador no puede cambiarlos).
 */
async function completarCompra(req, res, inicio) {
  try {
    const clave = String(req.body?.tokenComplemento ?? '');
    // Desde el perfil (api/recargar.js ya comprobó que el pedido es de esa cuenta): la huella guardada
    const hashPerfil = typeof req.claveHashPerfil === 'string' ? req.claveHashPerfil : '';
    const referencia = String(req.body?.referencia ?? '');
    if ((!hashPerfil && !CLAVE_COMPLEMENTO.test(clave)) || !/^\d{6}$/.test(referencia)) {
      return res.status(400).json({ status: 'error', message: 'Escribe los últimos 6 dígitos de la referencia del pago que hiciste para completar.' });
    }
    if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: MENSAJE_SIN_CONFIGURAR });

    const claveHash = hashPerfil || huella(clave);
    // Intentos fallidos por IP y por clave (frena probar referencias al azar)
    const clavesLimite = [`ip:${obtenerIp(req)}`, `completar:giftcards:${claveHash.slice(0, 24)}`];
    const minutosEspera = await minutosBloqueado(clavesLimite);
    if (minutosEspera > 0) {
      return res.status(429).json({ status: 'error', message: `Demasiados intentos fallidos. Espera ${minutosEspera} minutos para volver a intentar.` });
    }

    await motorPagos();
    const idPedido = `gft-${randomUUID()}`;
    const data = await completarConSupabase({ idPedido, claveHash, referencia, telefono: telefonoCliente(req.body?.telefono), inicio });

    if (data?.status !== 'success' && !data?.insuficiente && !data?.sinCulpa) await registrarFallo(clavesLimite);

    if (data?.status === 'success' && data.codigoDescuento) {
      await registrarUsoDescuento({
        codigo: String(data.codigoDescuento), montoCobrado: Number(data.precio) || 0,
        idJugador: String(data.telefono || 'gift card'), juego: 'Gift Cards',
      });
    }

    return res.status(data?.pendiente ? 202 : 200).json(respuestaCompra(data, clave));
  } catch (error) {
    console.error('Error al completar un pago de Gift Cards:', error.message);
    return res.status(error.name === 'ErrorExterno' ? 503 : 500).json({ status: 'error', message: 'Error interno de conexión con el servidor.' });
  }
}

// =========================================================================
// COBRO Y ENTREGA (Supabase): apartar el pago → si no alcanza, "por completar" → compra en Central One →
// pago usado. El código se devuelve al cliente (página) o al administrador (recarga rápida).
// =========================================================================
async function compraConSupabase({ idPedido, referencia, paquete, precio, claveHash, codigoDescuento, telefono, respaldo, inicio }) {
  const pago = await tomarPago(referencia, idPedido, 'giftcards', precio);
  if (!pago.encontrado) return { status: 'error', message: pago.message };
  // margenActual(): ±1 Bs como siempre; hasta 50 Bs de menos SOLO en la recarga rápida del panel
  if (pago.monto < precio - margenActual()) {
    let g;
    try {
      g = await guardarPorCompletar({ idPedido, referencia: pago.referencia, claveHash, precio, pagado: pago.monto, juego: 'giftcards',
        datos: { paquete, codigoDescuento, telefono } });
    } catch (error) {
      // Sin esto el pago quedaba "en proceso" para siempre ("Otro cliente está procesando esta referencia")
      return noEntregado({ idPedido, motivo: `no se pudo guardar el pago por completar (${error.message.slice(0, 120)})`, liberar: pago.referencia, falloTecnico: true });
    }
    const falta = Math.round((precio - pago.monto) * 100) / 100;
    return {
      status: 'error', insuficiente: true, montoPagado: pago.monto, precioOficial: precio,
      ...(g?.status === 'success' && { porCompletar: true, falta, horas: 48 }),
      message: `Pago insuficiente: encontramos ${formatearVES(pago.monto)} Bs, pero este paquete cuesta ${formatearVES(precio)} Bs.`
        + (g?.status === 'success' ? ` Faltan ${formatearVES(falta)} Bs: paga la diferencia y escribe la nueva referencia para completar tu compra.` : ''),
    };
  }
  return entregarCodigo({ idPedido, paquete, referencias: [pago.referencia], liberar: pago.referencia, respaldo, telefono, inicio });
}

async function completarConSupabase({ idPedido, claveHash, referencia, telefono, inicio }) {
  const r = await completarPago(claveHash, referencia, idPedido, 'giftcards');
  if (!r?.valido) return { status: 'error', complementoInvalido: true, message: String(r?.message || 'No encontramos este pago por completar.') };
  if (!r.encontrado) return { status: 'error', message: r.message };
  if (!r.completo) {
    const falta = Number(r.falta) || 0;
    return { status: 'error', insuficiente: true, porCompletar: true, montoPagado: Number(r.pagadoTotal) || 0, precioOficial: Number(r.precio) || 0,
      falta, horas: 48, message: `Pago insuficiente: con este pago llevas ${formatearVES(Number(r.pagadoTotal) || 0)} Bs y faltan ${formatearVES(falta)} Bs. Paga la diferencia y escribe la nueva referencia.` };
  }
  // La fila del pedido original toma este id (compra de Central One): así la encuentra el webhook
  pedidoDeEntrega(idPedido);
  const paquete = String(r.paquete || '');
  let respaldo = null;
  try {
    const filas = await paquetesSupabase();
    const f = filas.find((x) => String(x.paquete).trim() === paquete);
    if (f) respaldo = { producto: f.producto, enStock: f.en_stock };
  } catch (error) {
    console.error(`Gift Cards: no se pudieron leer los paquetes al completar el pedido ${idPedido}:`, error.message);
  }
  const datos = await entregarCodigo({ idPedido, paquete, referencias: r.referencias || [], respaldo, telefono: telefono || String(r.telefono || ''), inicio });
  return { ...datos, telefono: r.telefono, paquete: r.paquete, precio: r.precio, codigoDescuento: r.codigoDescuento };
}

// Pago(s) ya apartado(s): la compra va a Central One. Sin código el pago se libera (compra nueva:
// `liberar`) o queda guardado para que el administrador lo entregue (pago completado).
async function entregarCodigo({ idPedido, paquete, referencias, liberar, respaldo, telefono, inicio }) {
  const apiKey = llaveGift();
  if (!apiKey) {
    console.error('🚨 Gift Cards: falta la llave roblox_nuevo en Vercel (no se puede comprar).');
    return noEntregado({ idPedido, motivo: 'falta la llave de Central One en Vercel', liberar, falloTecnico: true });
  }
  if (!PRODUCTO_VALIDO.test(String(respaldo?.producto || ''))) {
    return noEntregado({ idPedido, motivo: `"${paquete}" no tiene producto de Central One en Precios`, liberar });
  }
  return comprarEnCentralOne({ apiKey, productId: respaldo.producto, referencias, liberar, telefono, idPedido, inicio });
}

// Todos los pagos del pedido quedan usados (un pago completado trae varios)
async function usarPagos(referencias, idPedido) {
  for (const ref of referencias) {
    await cambiarPago(ref, 'usado', { idPedido }).catch((e) =>
      console.error(`🚨 Gift Cards: pedido ${idPedido} entregado pero el pago …${String(ref).slice(-6)} no se pudo marcar usado: ${e.message}`));
  }
}

// No se entregó nada: una compra nueva libera su pago; un pago completado queda guardado (WhatsApp)
async function noEntregado({ idPedido, motivo, liberar, falloTecnico = false, agotado = false }) {
  console.error(`❌ Gift Cards, pedido ${idPedido}: ${motivo}${liberar ? ' → se libera el pago' : ''}.`);
  if (liberar) {
    await cambiarPago(liberar, 'verificado', { soloSi: 'en_proceso' }).catch((e) =>
      console.error(`🚨 Gift Cards: no se pudo liberar el pago …${String(liberar).slice(-6)} del pedido ${idPedido}: ${e.message}`));
    return falloTecnico
      ? { status: 'error', sinCulpa: true, message: 'Fallo técnico momentáneo: tu pago no se usó. Intenta de nuevo en un minuto.' }
      : {
        status: 'error', ...(agotado && { agotado: true }), sinCulpa: true,
        message: agotado
          ? '⚠️ Este paquete se acaba de agotar. Tu pago no se usó: elige otro o abre el chat de soporte.'
          : 'Este producto no está disponible ahora. Tu pago no se usó: elige otro paquete o abre el chat de soporte.',
      };
  }
  return {
    status: 'error', ...(agotado && { agotado: true }), sinCulpa: true,
    message: agotado
      ? '⚠️ Este paquete se agotó justo ahora. Tu pago anterior sigue guardado: abre el chat de soporte y te lo entregamos.'
      : 'Este producto no está disponible ahora. Tu pago anterior sigue guardado: abre el chat de soporte para revisarlo.',
  };
}

/**
 * Se compra el código en Central One con el pago ya apartado.
 *  - llegó el código  → pago(s) usado(s) y el código para el cliente.
 *  - no se compró     → noEntregado (una compra nueva libera el pago).
 *  - no se sabe o tarda → pago(s) usado(s) (nunca se liberan con la duda) y el pedido queda "en revisión"
 *    con la nota para el administrador; el código llega por el aviso (api/centralone-webhook.js), que lo
 *    guarda en el pedido y lo pasa a "completado". Respuesta 202 (pendiente).
 * La Idempotency-Key es el idPedido (gft-…): repetir el pedido nunca compra dos códigos.
 */
async function comprarEnCentralOne({ apiKey, productId, referencias, liberar, telefono, idPedido, inicio }) {
  const pendiente = async (nota) => {
    await usarPagos(referencias, idPedido);
    notaParaHistorial(`${nota}${telefono ? ` · WhatsApp ${telefono}` : ''}`);
    return { status: 'error', pendiente: true, sinCulpa: true, message: 'Fallo técnico momentáneo: tu compra quedó en proceso. Si en 5 minutos no recibes tu código, abre el chat de soporte.' };
  };

  // ¿Sigue en el catálogo y con stock? (antes de gastar saldo; una gift card no pide datos de nadie)
  let datos = await datosParaPedido({ apiKey, productId, idJugador: '' });
  if (datos.error) {
    // La copia de 15 min puede quedar vieja: se reintenta SOLO la lectura, nunca la creación del pedido.
    console.error(`⚠️ Gift Cards: se vuelve a leer el catálogo antes de rechazar ${productId}: ${datos.error}`);
    datos = await datosParaPedido({ apiKey, productId, idJugador: '', frescoMs: 0 });
  }
  if (datos.error) return noEntregado({ idPedido, motivo: datos.error, liberar, agotado: datos.tipo === 'sin_stock' });

  const orden = await crearPedidoCentralOne({
    apiKey, productId, payload: datos.payload, idempotencia: idPedido, nota: `Level Up ${idPedido}`, tiempoMs: TIEMPO_PEDIDO_CENTRALONE_MS,
  });
  if (orden.tipo === 'rechazo') {
    if (orden.codigo === 'insufficient_balance') console.error('🚨 Central One: SIN SALDO para comprar gift cards. Recargar saldo en el portal.');
    return noEntregado({ idPedido, motivo: orden.motivo, liberar, agotado: orden.codigo === 'insufficient_stock' });
  }
  if (orden.tipo === 'incierto') {
    console.error(`⚠️ Gift Cards (Central One), pedido ${idPedido}: ${orden.motivo}`);
    return pendiente(`SIN CONFIRMAR en Central One: ${orden.motivo} Buscar la nota "Level Up ${idPedido}" en el portal: si existe, el código llega solo por el aviso.`);
  }

  const { id: idOrden, referencia } = orden.orden;
  console.info(`✅ Central One aceptó el pedido ${referencia} (${orden.orden.total}) de gift card para el pedido ${idPedido}`);
  const espera = await esperarCodigo({ apiKey, idOrden, limite: inicio + LIMITE_COMPRA_API_MS });
  if (espera.fallo) return noEntregado({ idPedido, motivo: `${espera.fallo}, pedido ${referencia}`, liberar });
  if (!espera.codigo) {
    console.error(`⚠️ Gift Cards: pedido ${referencia} pagado en Central One pero ${espera.pendiente}`);
    return pendiente(`PAGADO en Central One (pedido ${referencia}) pero ${espera.pendiente}: el código llega por el aviso y queda en este pedido. ENVIARLO POR WHATSAPP.`);
  }
  await usarPagos(referencias, idPedido);
  return { status: 'success', code: espera.codigo, message: '¡Código comprado con éxito!' };
}
