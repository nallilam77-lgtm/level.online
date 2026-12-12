// Tiendas de los juegos nuevos de Central One.
// Los ocho juegos comparten el mismo flujo de precios, pagos y pedidos para evitar lógica duplicada.
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { obtenerIp, minutosBloqueado, registrarFallo } from '../limitador.js';
import { conCache, catalogoValido, cabecerasCachePrecios, ErrorExterno } from '../externo.js';
import { PAQUETE_VALIDO, telefonoCliente } from '../validacion.js';
import { preciosSoloSupabase } from '../precios.js';
import { validarJugador } from '../validador.js';
import { crearAccionDescuento, aplicarDescuentoARecarga, registrarUsoDescuento } from '../descuentos.js';
import { premioParaRecarga, anotarRecarga, crearAccionFidelidad, conDestacados } from '../fidelidad.js';
import { catalogo, datosParaPedido, crearPedidoCentralOne, esperarCodigo, llaveJuegosNuevos } from '../centralone.js';
import { supabaseActivo, leerDonde, actualizar, guardar, leer } from '../supabase.js';
import { motorPagos, tomarPago, cambiarPago, guardarPorCompletar, completarPago, margenActual } from '../motor-pagos.js';
import { formatearVES, limpiarMontoVES } from '../recarga-comun.js';
import { pedidoDeEntrega, notaParaHistorial } from '../historial.js';

const CONFIG = {
  arenabreakout: {
    nombre: 'Arena Breakout', codigo: 'ab', familia: /arena\s*breakout(?!\s*infinite)/i,
    carpeta: 'arena breakout',
    imagen: (n) => /monthly advanced battle pass/i.test(n) ? 'pase avanzado.png'
      : /monthly premium battle pass/i.test(n) ? 'pase premiun.png'
        : /quarterly premium battle pass/i.test(n) ? 'pase premiun trimenstreal.png' : '',
  },
  arenabreakoutinfinite: {
    nombre: 'Arena Breakout Infinite', codigo: 'abi', familia: /arena\s*breakout\s*infinite/i,
    carpeta: 'arena breakout infiniti',
    imagen: (n) => /advanced battle pass activation/i.test(n) ? 'avanzado battle pase.png'
      : /premium battle pass activation/i.test(n) ? 'premiun batle pase.png' : '',
  },
  pubgmobile: {
    nombre: 'PUBG Mobile', codigo: 'pubg', familia: /pubg\s*mobile/i,
    carpeta: 'pugb',
    imagen: (n) => /\bwow coins?\b/i.test(n) ? 'wow coins.png'
      : /\buc\b/i.test(n) ? 'uc.png'
        : /elite pass/i.test(n) ? 'elite pass all.png' : '',
    validaId: true,
  },
  honorofkings: {
    nombre: 'Honor of Kings', codigo: 'hok', familia: /honor\s*of\s*kings/i,
    imagen: () => '',
  },
  monsterhunteroutlanders: {
    nombre: 'Monster Hunter Outlanders', codigo: 'mho', familia: /monster\s*hunter\s*outlanders/i,
    carpeta: 'moster hunter',
    region: /^LATAM$/i, imagen: (n) => /crimson crest coins/i.test(n) ? 'Crimson Crest Coins.png' : '',
  },
  farlight: {
    nombre: 'Farlight 84', codigo: 'far', familia: /farlight\s*84/i,
    carpeta: 'farligh',
    imagen: (n) => /^Farlight 84\s*[·-]\s*\d+/i.test(n) ? 'diamantes.png' : '',
  },
  marvelrivals: {
    nombre: 'Marvel Rivals', codigo: 'mr', familia: /marvel\s*rivals/i,
    imagen: () => '',
  },
  lordsmobile: {
    nombre: 'Lords Mobile', codigo: 'lords', familia: /lords\s*mobile/i,
    carpeta: 'lordmobile',
    imagen: (n) => /diamantes/i.test(n) ? 'diamantes.png'
      : /pase semanal/i.test(n) ? 'pasesemanal.png'
        : /pase mensual/i.test(n) ? 'pasemensual.png' : '',
  },
  // Roblox por ID: Robux directos al usuario (requires_target). Sin filtro de imagen: se publican
  // todos los productos directos de la familia Roblox. El usuario no se puede validar: se confirma.
  robloxid: { nombre: 'Roblox por ID', codigo: 'rbxid', familia: /roblox/i },
  // TikTok: solo códigos de región Indonesia (ID). El cliente debe aceptar la advertencia de VPN
  // (modal obligatorio en la página); el servidor exige termsAccepted y lo guarda en la orden.
  tiktok: {
    nombre: 'TikTok', codigo: 'tt', familia: /tiktok/i, region: /^(ID|indonesia)$/i,
    carpeta: 'tik tok', imagen: () => 'tarjeta.png',
  },
};

const TIEMPO_PEDIDO_MS = 30_000;
const ESPERA_CODIGO_MS = 150_000;
const CODIGO_PRODUCTO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAVE_COMPLEMENTO = /^[A-Za-z0-9_-]{32,64}$/;
const huella = (texto) => createHash('sha256').update(String(texto)).digest('hex');
const llave = llaveJuegosNuevos;
const configDe = (juego) => CONFIG[juego] || null;
const imagenDe = (juego, nombre) => configDe(juego)?.imagen?.(String(nombre || '')) || '';

function productoPublicado(juego, producto) {
  const c = configDe(juego);
  if (!c || !c.familia.test(String(producto?.product_family_name || ''))) return false;
  if (c.region && !c.region.test(String(producto?.region || ''))) return false;
  // Los códigos exigen codes:read: Gift Cards/Roblox ya usa la llave con ese permiso.
  if (producto?.requires_target !== true && ['honorofkings', 'pubgmobile'].includes(juego)
    && !String(process.env.roblox_nuevo || '').trim()) return false;
  // Si el usuario aportó una carpeta de productos, solo se publican las familias con arte asociado.
  return !['honorofkings', 'marvelrivals'].includes(juego) && c.imagen
    ? Boolean(imagenDe(juego, producto?.name))
    : true;
}

async function productosMeta(juego, filas) {
  const apiKey = llave();
  const productos = new Map();
  const ids = [...new Set(filas.map((f) => String(f.producto || '')).filter((id) => CODIGO_PRODUCTO.test(id)))];
  if (!ids.length) return productos;
  try {
    if (apiKey) {
      const items = await catalogo(apiKey);
      for (const p of items) {
        if (ids.includes(p.product_id)) productos.set(p.product_id, { ...p, catalogoLive: true });
      }
    }
  } catch (error) {
    console.error(`⚠️ Central One: no se pudo consultar el catálogo de ${configDe(juego)?.nombre}: ${error.message}`);
  }
  // Para mostrar precios se puede usar el nombre/familia guardado en Supabase si la consulta actual
  // falla. La compra vuelve a exigir el producto presente en el catálogo en vivo antes de tomar el pago.
  const faltan = ids.filter((id) => !productos.has(id));
  if (faltan.length) {
    try {
      const filasBD = await leerDonde('centralone_catalogo', `producto=in.(${faltan.join(',')})`, 'producto,nombre,familia,region,en_stock');
      for (const f of Array.isArray(filasBD) ? filasBD : []) {
        const familia = String(f.familia || '');
        const nombre = String(f.nombre || '');
        const esCodigo = (juego === 'honorofkings' && /token\s*redeem\s*code/i.test(familia))
          || (juego === 'pubgmobile' && /midasbuy/i.test(nombre));
        productos.set(f.producto, {
          product_id: f.producto, name: nombre, product_family_name: familia, region: f.region || '',
          in_stock: f.en_stock === true, requires_target: !esCodigo, catalogoLive: false,
        });
      }
    } catch (error) {
      console.error(`⚠️ ${configDe(juego)?.nombre}: no se pudo leer el catálogo guardado (${error.message})`);
    }
  }
  return productos;
}

async function filasDe(juego) {
  if (!supabaseActivo()) throw new ErrorExterno('Supabase no está configurado');
  const { datos } = await conCache(`precios:nuevos:${juego}`,
    () => preciosSoloSupabase(juego),
    { frescoMs: 30_000, respaldoMs: 10 * 60_000, esValido: catalogoValido });
  return Array.isArray(datos?.catalogo) ? datos.catalogo : [];
}

async function catalogoPublico(juego) {
  const filas = await filasDe(juego);
  const meta = await productosMeta(juego, filas);
  const activos = filas.filter((f) => f.activo);
  const conPrecio = activos.filter((f) => Number(f.precioCobro) > 0 || limpiarMontoVES(f.precio) > 0);
  const conStock = conPrecio.filter((f) => f.en_stock);
  const unitarios = conStock.filter((f) => Number(f.cantidad) === 1);
  const nombresValidos = unitarios.filter((f) => PAQUETE_VALIDO.test(String(f.diamantes || '')));
  const conMeta = nombresValidos.filter((f) => meta.has(f.producto));
  const publicables = conMeta.filter((f) => productoPublicado(juego, meta.get(f.producto)));
  if (!publicables.length) {
    console.error(`⚠️ ${configDe(juego).nombre}: diagnóstico de catálogo vacío ${JSON.stringify({
      filas: filas.length, activos: activos.length, conPrecio: conPrecio.length, conStock: conStock.length,
      unitarios: unitarios.length, nombresValidos: nombresValidos.length, conMeta: conMeta.length, publicables: publicables.length,
    })}`);
  }
  return publicables.map((f) => {
    const producto = meta.get(f.producto);
    return ({
      paquete: f.diamantes,
      producto: f.diamantes,
      precio: formatearVES(Number(f.precioCobro) > 0 ? Number(f.precioCobro) : limpiarMontoVES(f.precio)),
      ...(f.seccion && { seccion: f.seccion }),
      requiereId: producto?.requires_target === true,
      entregaCodigo: producto?.requires_target !== true,
      region: String(producto?.region || ''),
      ...(imagenDe(juego, producto?.name) && {
        imagen: `/img/productos/${encodeURIComponent(configDe(juego).carpeta)}/${encodeURIComponent(imagenDe(juego, producto?.name))}?v=1`,
      }),
    });
  });
}

async function catalogoDestacado(juego) {
  return conDestacados(juego, await catalogoPublico(juego));
}

async function precios(req, res) {
  const juego = String(req.query?.juego || '');
  if (!configDe(juego)) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  try {
    const paquetes = await catalogoDestacado(juego);
    if (!paquetes.length) throw new ErrorExterno('sin paquetes a la venta');
    cabecerasCachePrecios(res);
    return res.status(200).json({ status: 'success', catalogo: paquetes });
  } catch (error) {
    console.error(`⚠️ precios: no se pudo cargar ${configDe(juego).nombre}: ${error.message}`);
    return res.status(503).json({ status: 'error', message: 'No pudimos cargar los precios. Intenta de nuevo en un momento.' });
  }
}

const limitesVerificacion = new Map();
async function verificar(req, res) {
  const juego = String(req.query?.juego || '');
  const c = configDe(juego);
  if (!c) return res.status(400).json({ valid: false, message: 'Juego no válido.' });
  if (req.method !== 'POST') return res.status(405).json({ valid: false, message: 'Método no permitido.' });
  const id = String(req.body?.id ?? '').trim();
  if (!/^[A-Za-z0-9._-]{3,40}$/.test(id)) {
    return res.status(400).json({ valid: false, message: 'Escribe un ID válido (3 a 40 letras o números).' });
  }
  const ip = obtenerIp(req);
  const ahora = Date.now();
  const recientes = (limitesVerificacion.get(ip) || []).filter((t) => ahora - t < 60_000);
  if (recientes.length >= 10) return res.status(429).json({ valid: false, message: 'Demasiadas verificaciones. Espera un minuto.' });
  limitesVerificacion.set(ip, [...recientes, ahora]);
  if (limitesVerificacion.size > 5000) limitesVerificacion.delete(limitesVerificacion.keys().next().value);
  if (!c.validaId) return res.status(200).json({ valid: true, verificado: false, message: 'No podemos confirmar si este ID existe. Revisa que esté bien escrito.' });
  try {
    const resultado = await validarJugador(juego, id);
    return res.status(200).json({
      valid: resultado.verificado ? resultado.valid : true,
      verificado: resultado.verificado === true,
      ...(resultado.player_name && { player_name: String(resultado.player_name).slice(0, 60) }),
      ...(!resultado.verificado && { message: 'No pudimos confirmar el ID ahora. Intenta de nuevo más tarde.' }),
      ...(resultado.verificado && !resultado.valid && { message: `Ese ID no existe en ${c.nombre}. Revísalo.` }),
    });
  } catch (error) {
    console.error(`⚠️ validador ${c.nombre}: ${error.message}`);
    return res.status(200).json({ valid: true, verificado: false, message: 'No pudimos confirmar el ID ahora. Intenta de nuevo más tarde.' });
  }
}

export const acciones = {
  precios,
  verificar,
  descuento: async (req, res) => {
    const juego = String(req.query?.juego || '');
    if (!configDe(juego)) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
    return crearAccionDescuento(configDe(juego).nombre, () => catalogoDestacado(juego))(req, res);
  },
  fidelidad: async (req, res) => {
    const juego = String(req.query?.juego || '');
    if (!configDe(juego)) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
    return crearAccionFidelidad(juego, () => catalogoDestacado(juego))(req, res);
  },
};

async function prepararProducto(juego, paquete, id) {
  const filas = await filasDe(juego);
  const fila = filas.find((f) => String(f.diamantes).trim() === paquete);
  if (!fila || !(Number(fila.precioCobro) > 0 || limpiarMontoVES(fila.precio) > 0)) {
    return { error: 'Ese paquete ya no está disponible. Recarga la página.' };
  }
  if (Number(fila.cantidad) !== 1) return { error: 'Este paquete no está configurado para venta individual.' };
  const meta = await productosMeta(juego, [fila]);
  const producto = meta.get(fila.producto);
  if (!producto || !productoPublicado(juego, producto)) return { error: 'Ese paquete no está disponible. Recarga la página.' };
  if (producto.catalogoLive !== true) return { error: 'No pudimos actualizar el catálogo ahora. Tu pago no se usó; intenta de nuevo más tarde.' };
  if (!CODIGO_PRODUCTO.test(String(fila.producto || ''))) return { error: 'El paquete no está disponible. Actualiza la página o contacta soporte.' };
  if (producto.requires_target === true && !id) return { error: 'Escribe el ID del jugador antes de continuar.' };
  const datos = await datosParaPedido({
    apiKey: llave(), productId: fila.producto, idJugador: id || '',
  });
  if (datos.error) return { error: 'Este paquete no está disponible por ahora. No se usó tu pago.' };
  return { fila, producto, datos };
}

function idempotencia(juego, idPedido, codigoDigital) {
  return `${codigoDigital ? 'ngc' : 'ng'}-${configDe(juego).codigo}-${idPedido}`;
}

async function entregar({ req, res, juego, idPedido, id, paquete, fila, producto, datos, referencias, precio,
  desc, telefono, inicio, idCuenta, liberar, registrarPedido }) {
  const apiKey = llave();
  // Respaldo anti-reclamos: la aceptación de la advertencia queda como booleano en la orden.
  const marcarTerms = async () => {
    if (req.body?.termsAccepted !== true) return;
    await actualizar('recargas', `id_pedido=eq.${encodeURIComponent(idPedido)}`, { terms_accepted: true }).catch((e) =>
      console.error(`⚠️ ${configDe(juego).nombre}: no se pudo guardar terms_accepted del pedido ${idPedido}: ${e.message}`));
  };
  const codigoDigital = producto.requires_target !== true;
  const pedidoIdempotente = idempotencia(juego, idPedido, codigoDigital);
  // Fila de pedido visible para el administrador aunque el cliente no tenga sesión (sin ella el
  // historial no crea fila). Nunca pisa un pedido ya completado/entregado.
  const asegurarPedido = async (nota) => {
    try {
      const [ya] = (await leer('recargas', { id_pedido: idPedido }, 'id_pedido,estado').catch(() => [])) || [];
      if (ya) return;
      await guardar('recargas', {
        id_pedido: idPedido, juego, cuenta: idCuenta || 'Código digital', id_jugador: id || null,
        paquete, precio: Number(precio) || 0, referencia: String(referencias[0] || '').slice(-5),
        estado: 'en_revision', nota_admin: String(nota).slice(0, 500),
        creado: new Date().toISOString(), actualizado: new Date().toISOString(),
      }, 'id_pedido');
    } catch (e) {
      console.error(`🚨 ${configDe(juego).nombre}: no se pudo crear la fila de revisión del pedido ${idPedido}: ${e.message}`);
    }
  };
  const pendiente = async (mensaje) => {
    await marcarPagosUsados();
    await asegurarPedido(mensaje);
    notaParaHistorial(`${mensaje}${telefono ? ` · WhatsApp ${telefono}` : ''}`);
    registrarPedido?.(); await marcarTerms();
    return res.status(202).json({
      status: 'success', entrega: 'en_camino', pendiente: true,
      message: codigoDigital
        ? 'Tu compra quedó en proceso. El código aparecerá en el historial cuando esté listo.'
        : 'Tu recarga quedó en proceso. Puedes consultar el estado de tu pedido en el inicio.',
    });
  };
  const marcarPagosUsados = async () => {
    for (const ref of referencias) {
      await cambiarPago(ref, 'usado', { idPedido }).catch((error) =>
        console.error(`🚨 ${configDe(juego).nombre}: no se pudo cerrar el pago …${ref.slice(-5)} del pedido ${idPedido}: ${error.message}`));
    }
  };
  const cerrarPagoExitoso = async () => {
    if (liberar) {
      await cambiarPago(liberar, 'usado', { idPedido }).catch((error) =>
        console.error(`🚨 No se pudo cerrar el pago del pedido ${idPedido}: ${error.message}`));
      return;
    }
    await marcarPagosUsados();
  };
  const anotarDescuento = async () => {
    if (!desc?.codigo) return;
    try {
      await registrarUsoDescuento({
        codigo: desc.codigo, montoCobrado: precio, idPedido, idJugador: idCuenta,
        juego: configDe(juego).nombre,
      });
    } catch (error) {
      console.error(`⚠️ ${configDe(juego).nombre}: no se pudo anotar el descuento: ${error.message}`);
    }
  };
  const orden = await crearPedidoCentralOne({
    apiKey, productId: fila.producto, payload: datos.payload, idempotencia: pedidoIdempotente,
    nota: `Level Up ${idPedido}`, tiempoMs: TIEMPO_PEDIDO_MS,
  });
  if (orden.tipo === 'rechazo') {
    console.error(`❌ ${configDe(juego).nombre}, pedido ${idPedido}: ${orden.motivo}`);
    if (liberar) {
      await cambiarPago(liberar, 'verificado', { soloSi: 'en_proceso' }).catch((error) =>
        console.error(`🚨 No se pudo liberar el pago …${liberar.slice(-5)}: ${error.message}`));
    } else {
      for (const ref of referencias) await cambiarPago(ref, 'usado', { idPedido }).catch(() => {});
      pedidoDeEntrega(idPedido);
      notaParaHistorial(`Pago completado, pero no se pudo completar el pedido (${orden.codigo}); revisar con soporte`);
      return res.status(202).json({ status: 'error', pendiente: true, message: 'El pago quedó guardado para revisión por soporte.' });
    }
    return res.status(400).json({ status: 'error', message: 'No pudimos completar el pedido. Tu pago no se usó; revisa los datos o contacta soporte.' });
  }
  if (orden.tipo === 'incierto') {
    console.error(`⚠️ ${configDe(juego).nombre}, pedido ${idPedido}: ${orden.motivo}`);
    return pendiente(`No se confirmó el resultado de la recarga; revisar el pedido con referencia Level Up ${idPedido}`);
  }
  if (codigoDigital) {
    const resultado = await esperarCodigo({
      apiKey, idOrden: orden.orden.id, limite: inicio + ESPERA_CODIGO_MS, nombreJuego: configDe(juego).nombre,
    });
    if (resultado.fallo) {
      if (liberar) await cambiarPago(liberar, 'verificado', { soloSi: 'en_proceso' }).catch(() => {});
      else {
        for (const ref of referencias) await cambiarPago(ref, 'usado', { idPedido }).catch(() => {});
        pedidoDeEntrega(idPedido);
        notaParaHistorial('El pedido de código no se completó; revisar manualmente');
        return res.status(202).json({ status: 'error', pendiente: true, message: 'El pago quedó guardado para revisión por soporte.' });
      }
      return res.status(400).json({ status: 'error', message: 'No pudimos completar la compra. Tu pago no se usó.' });
    }
    if (!resultado.codigo) return pendiente(`Código pendiente; buscar el pedido ${orden.orden.referencia} y enviarlo por el historial si no llega`);
    await cerrarPagoExitoso();
    registrarPedido?.(); await marcarTerms();
    await anotarDescuento();
    // Respaldo: si la fila del pedido YA existe (p. ej. pago aprobado a mano), se le pone el código de una.
    // En una compra normal la fila se crea después de responder y el código lo guarda historial.js (guardarFila).
    await actualizar('recargas', `id_pedido=eq.${encodeURIComponent(idPedido)}`, { codigo: resultado.codigo.slice(0, 80) }).catch((e) =>
      console.error(`🚨 ${configDe(juego).nombre}: no se pudo guardar el código del pedido ${idPedido}: ${e.message}`));
    return res.status(200).json({ status: 'success', code: resultado.codigo, message: '¡Tu código de canje está listo!' });
  }
  await cerrarPagoExitoso();
  registrarPedido?.(); await marcarTerms();
  await anotarDescuento();
  const enCamino = !/^(completed|delivered)$/i.test(String(orden.orden.status || ''));
  return res.status(200).json({
    status: 'success', ...(enCamino && { entrega: 'en_camino' }),
    message: enCamino ? '¡Pedido recibido! Tu recarga está en camino.' : '¡Recarga completada!',
  });
}

async function recargar(req, res) {
  const juego = String(req.query?.juego || '');
  const c = configDe(juego);
  if (!c) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  // TikTok Indonesia: sin la aceptación explícita de la advertencia (VPN + no reembolsos) no se compra.
  if (juego === 'tiktok' && req.body?.termsAccepted !== true) {
    return res.status(400).json({ status: 'error', message: 'Debes aceptar la advertencia de región Indonesia (VPN) y de no reembolsos antes de comprar.' });
  }
  const inicio = Date.now();
  if (req.body?.tokenComplemento !== undefined) return completar(req, res, juego, inicio);
  if (!supabaseActivo() || !llave()) return res.status(503).json({ status: 'error', message: 'Las recargas no están disponibles en este momento.' });

  const paquete = String(req.body?.paquete || '').trim();
  const id = String(req.body?.id || '').trim();
  const referencia = String(req.body?.referencia || '');
  const telefono = telefonoCliente(req.body?.telefono);
  if (!PAQUETE_VALIDO.test(paquete) || !/^\d{5}$/.test(referencia)
    || (id && !/^[A-Za-z0-9._-]{3,40}$/.test(id))) {
    return res.status(400).json({ status: 'error', message: 'Revisa el paquete, el ID y los últimos 5 dígitos de tu pago.' });
  }
  const ip = obtenerIp(req);
  const claveLimite = [`ip:${ip}`];
  const minutos = await minutosBloqueado(claveLimite);
  if (minutos > 0) return res.status(429).json({ status: 'error', message: `Demasiados intentos. Espera ${minutos} minutos.` });
  let pedidoIncierto = null;
  try {
    await motorPagos();
    const pre = await prepararProducto(juego, paquete, id);
    if (pre.error) return res.status(400).json({ status: 'error', message: pre.error });
    if (pre.producto.requires_target === true && !c.validaId && req.body?.confirmoIdNoVerificado !== true) {
      return res.status(400).json({ status: 'error', message: 'Confirma que revisaste el ID: no podemos comprobarlo para este juego.' });
    }
    if (c.validaId && pre.producto.requires_target === true) {
      const resultado = await validarJugador(juego, id);
      if (!resultado.verificado) return res.status(503).json({ status: 'error', message: 'No pudimos confirmar tu ID ahora. No se usó tu pago; intenta de nuevo más tarde.' });
      if (!resultado.valid) return res.status(400).json({ status: 'error', message: `Ese ID no existe en ${c.nombre}. No se usó tu pago.` });
    }
    const precioLista = Number(pre.fila.precioCobro) > 0 ? Number(pre.fila.precioCobro) : limpiarMontoVES(pre.fila.precio);
    const descuento = await aplicarDescuentoARecarga(req.body?.codigoDescuento, precioLista);
    if (descuento.error) return res.status(descuento.error.codigo).json(descuento.error.cuerpo);
    const fiel = await premioParaRecarga({ juego, firma: req.body?.premioFidelidad, desc: descuento.desc, precio: descuento.precio });
    const idPedido = req.idPedidoForzado || randomUUID();
    const token = randomBytes(24).toString('base64url');
    const cuenta = id || 'Código digital';
    pedidoIncierto = { idPedido, cuenta, paquete, premio: fiel.porcentaje, precioLista, precio: fiel.precio };
    const pago = await tomarPago(referencia, idPedido, juego, fiel.precio);
    if (!pago.encontrado) {
      pedidoIncierto = null;
      if (pago.motivo !== 'por_aprobar') await registrarFallo(claveLimite);
      return res.status(pago.motivo === 'por_aprobar' ? 202 : 400).json({
        status: 'error', message: pago.message,
        ...(pago.motivo === 'por_aprobar' && { solicitudPago: pago.solicitudPago }),
      });
    }
    pedidoIncierto.referenciaCompleta = pago.referencia;
    if (pago.monto < fiel.precio - margenActual()) {
      anotarRecarga({ juego, cuenta, paquete, idPedido, premio: fiel.porcentaje, precioLista, precio: fiel.precio });
      const guardado = await guardarPorCompletar({
        idPedido, referencia: pago.referencia, claveHash: huella(token), precio: fiel.precio,
        pagado: pago.monto, juego, datos: { id, paquete, telefono, codigoDescuento: descuento.desc?.codigo || '' },
      }).catch((error) => {
        console.error(`⚠️ ${c.nombre}: no se pudo guardar el pago incompleto: ${error.message}`);
        return null;
      });
      const faltante = Math.max(0, Math.round((fiel.precio - pago.monto) * 100) / 100);
      const entregado = guardado?.status === 'success';
      if (!entregado) {
        await cambiarPago(pago.referencia, 'usado', { idPedido }).catch((error) =>
          console.error(`🚨 ${c.nombre}: no se pudo bloquear el pago incompleto …${pago.referencia.slice(-5)}: ${error.message}`));
        notaParaHistorial('No se pudo guardar el pago incompleto de forma segura; revisar manualmente antes de volver a cobrar');
        return res.status(202).json({
          status: 'error', pendiente: true,
          message: 'Tu pago quedó guardado para revisión. No vuelvas a pagar la misma referencia; contacta soporte.',
        });
      }
      return res.status(400).json({
        status: 'error', insuficiente: true, montoPagado: pago.monto, precioOficial: fiel.precio, faltante,
        ...(entregado && { porCompletar: true, tokenComplemento: token, horasParaCompletar: 48 }),
        message: `Pago insuficiente: encontramos ${formatearVES(pago.monto)} Bs y faltan ${formatearVES(faltante)} Bs.`,
      });
    }
    return await entregar({
      req, res, juego, idPedido, id, paquete, fila: pre.fila, producto: pre.producto, datos: pre.datos,
      referencias: [pago.referencia], precio: fiel.precio, desc: descuento.desc, telefono, inicio, idCuenta: cuenta, liberar: pago.referencia,
      registrarPedido: () => anotarRecarga({ juego, cuenta, paquete, idPedido, premio: fiel.porcentaje, precioLista, precio: fiel.precio }),
    });
  } catch (error) {
    console.error(`Error al recargar ${c.nombre}: ${error.message}`);
    if (pedidoIncierto) {
      // Proteger con la referencia COMPLETA (la de 5 dígitos no coincide con pagos.referencia).
      const refCompleta = pedidoIncierto.referenciaCompleta || referencia;
      await cambiarPago(refCompleta, 'usado', { idPedido: pedidoIncierto.idPedido }).catch((e) =>
        console.error(`🚨 ${c.nombre}: no se pudo proteger el pago de una operación incierta: ${e.message}`));
      // Fila visible para el administrador aunque el cliente no tenga sesión.
      try {
        const [ya] = (await leer('recargas', { id_pedido: pedidoIncierto.idPedido }, 'id_pedido').catch(() => [])) || [];
        if (!ya) {
          await guardar('recargas', {
            id_pedido: pedidoIncierto.idPedido, juego, cuenta: pedidoIncierto.cuenta, paquete: pedidoIncierto.paquete,
            precio: Number(pedidoIncierto.precio) || 0, referencia: String(refCompleta).slice(-5),
            estado: 'en_revision', nota_admin: `Fallo al procesar (${String(error.message).slice(0, 160)}); pago protegido; verificar y entregar`.slice(0, 500),
            creado: new Date().toISOString(), actualizado: new Date().toISOString(),
          }, 'id_pedido');
        }
      } catch (e) {
        console.error(`🚨 ${c.nombre}: no se pudo crear la fila de revisión: ${e.message}`);
      }
      notaParaHistorial('No se pudo confirmar el procesamiento del pago; verificar antes de cualquier reintento');
      anotarRecarga({ juego, ...pedidoIncierto });
      return res.status(202).json({
        status: 'error', pendiente: true,
        message: 'No pudimos confirmar el resultado. Tu pago quedó protegido para revisión; no vuelvas a pagar la misma referencia.',
      });
    }
    if (error instanceof ErrorExterno) return res.status(503).json({ status: 'error', message: 'Servicio temporalmente no disponible. Tu pago no se usó.' });
    return res.status(503).json({ status: 'error', message: 'No pudimos procesar la recarga. Si pagaste, contacta soporte antes de volver a intentarlo.' });
  }
}

async function completar(req, res, juego, inicio) {
  const c = configDe(juego);
  const token = String(req.body?.tokenComplemento || '');
  const referencia = String(req.body?.referencia || '');
  const hashPerfil = typeof req.claveHashPerfil === 'string' ? req.claveHashPerfil : '';
  if ((!hashPerfil && !CLAVE_COMPLEMENTO.test(token)) || !/^\d{5}$/.test(referencia)) {
    return res.status(400).json({ status: 'error', message: 'Escribe los últimos 5 dígitos del nuevo pago.' });
  }
  if (!supabaseActivo() || !llave()) return res.status(503).json({ status: 'error', message: 'Las recargas no están disponibles en este momento.' });
  try {
    const claveHash = hashPerfil || huella(token);
    const claveLimite = [`ip:${obtenerIp(req)}`, `completar:${juego}:${claveHash.slice(0, 24)}`];
    const minutos = await minutosBloqueado(claveLimite);
    if (minutos > 0) return res.status(429).json({ status: 'error', message: `Demasiados intentos. Espera ${minutos} minutos.` });
    await motorPagos();
    const idPedido = req.idPedidoForzado || randomUUID();
    const resultado = await completarPago(claveHash, referencia, idPedido, juego);
    if (!resultado?.valido) return res.status(400).json({ status: 'error', complementoInvalido: true, message: resultado?.message || 'No encontramos este pago por completar.' });
    if (!resultado.encontrado) return res.status(400).json({ status: 'error', message: resultado.message });
    if (!resultado.completo) {
      return res.status(400).json({
        status: 'error', insuficiente: true, tokenComplemento: token,
        montoPagado: Number(resultado.pagadoTotal) || 0, precioOficial: Number(resultado.precio) || 0,
        faltante: Number(resultado.falta) || 0, horasParaCompletar: 48,
        message: `Aún faltan ${formatearVES(Number(resultado.falta) || 0)} Bs para completar el pago.`,
      });
    }
    const paquete = String(resultado.paquete || '');
    const id = String(resultado.id || resultado.datos?.id || '');
    const pre = await prepararProducto(juego, paquete, id);
    if (pre.error) {
      for (const ref of resultado.referencias || []) await cambiarPago(ref, 'usado', { idPedido }).catch(() => {});
      pedidoDeEntrega(idPedido);
      notaParaHistorial(`Pago completado, pero el paquete ya no está disponible: ${pre.error}`);
      return res.status(202).json({ status: 'error', pendiente: true, message: 'El pago quedó registrado y soporte revisará tu pedido.' });
    }
    if (c.validaId && pre.producto.requires_target === true) {
      const validacion = await validarJugador(juego, id);
      if (!validacion.verificado || !validacion.valid) {
        for (const ref of resultado.referencias || []) await cambiarPago(ref, 'usado', { idPedido }).catch(() => {});
        pedidoDeEntrega(idPedido);
        notaParaHistorial(`No se pudo confirmar el ID al completar el pago de ${paquete}; revisar manualmente`);
        return res.status(202).json({ status: 'error', pendiente: true, message: 'El pago quedó guardado para revisión por soporte.' });
      }
    }
    pedidoDeEntrega(idPedido);
    const refs = Array.isArray(resultado.referencias) ? resultado.referencias.map(String) : [];
    if (!refs.length) return res.status(202).json({ status: 'error', pendiente: true, message: 'El pago quedó guardado para revisión por soporte.' });
    const precio = Number(resultado.precio) || 0;
    return await entregar({
      req, res, juego, idPedido, id, paquete, fila: pre.fila, producto: pre.producto, datos: pre.datos,
      referencias: refs, precio, desc: resultado.codigoDescuento ? { codigo: String(resultado.codigoDescuento) } : null,
      telefono: telefonoCliente(resultado.telefono || req.body?.telefono), inicio, idCuenta: id || 'Código digital', liberar: null,
    });
  } catch (error) {
    console.error(`Error al completar pago de ${c.nombre}: ${error.message}`);
    return res.status(503).json({ status: 'error', message: 'No pudimos completar el pago ahora. Contacta soporte antes de volver a intentarlo.' });
  }
}

export { recargar };
