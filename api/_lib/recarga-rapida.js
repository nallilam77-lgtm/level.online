// RECARGA RÁPIDA (desde 2026-11-30): ventas por WhatsApp (o por teléfono) con los MISMOS pagos que cobra la
// página. Va en recargar.js por sus 180 s (la recarga corre por el camino NORMAL). Solo el administrador
// (esAdminToken: el token de Google de admin.html). Dos pasos, cada uno en una llamada:
//   paso "buscar":   { referencia } (los últimos 5 del cliente o la completa) → cómo está ese pago ANTES de
//                    tocar nada: libre en "pagos", usado (pagos / pagos_usados, conservados), una solicitud pendiente en
//                    "Revisar pagos" o recargas ya hechas con esos 5 dígitos (las 4 revisiones de
//                    COMMON_MISTAKES #20). No cambia nada: solo informa.
//   paso "recargar": { referencia, juego, id, zona?, paquetes: [nombres] (o paquete: uno) } → vuelve a comprobar TODO en el servidor y repite
//                    la recarga por el camino normal (conHistorial + juego.recargar, idPedido nuevo): la tienda
//                    toma el pago con pagos_tomar, valida el ID, compra en Central One y guarda el pedido
//                    (en "recargas", sin sesión: el cliente lo ve en "Consulta tus últimas recargas" con su ID).
//                    El pago ELEGIDO se aparta ANTES con pagos_cambiar (solo si sigue libre): si hay otro libre
//                    con los mismos 5 dígitos, la tienda no se lleva el más reciente sin querer (lo encuentra
//                    por su idPedido, el mismo camino de repetirRecarga). Si algo falla, queda en Revisión como
//                    cualquier recarga: nunca se pierde ni se repite.
// Fase 1: Free Fire, Blood Strike y Mobile Legends. Fase 2 (desde 2026-12-01): Roblox — el CÓDIGO se le
// entrega al administrador en la respuesta ("codigo") para que lo mande por WhatsApp; si tarda (Central One),
// la tienda responde 202 con el pago usado y el código llega por el aviso (queda en el pedido). Las 202 de
// FF/BS/ML (incierto o fallo técnico) también dejan el pago usado y el pedido en Revisión: nada que repetir.
import { randomUUID } from 'node:crypto';
import { supabaseActivo, leer, leerDonde, guardar, esAdminToken } from './supabase.js';
import { tokenDe, conHistorial, notaParaHistorial } from './historial.js';
import { limpiarMontoVES, formatearVES } from './recarga-comun.js';
import { MARGEN_RAPIDA_BS, deficitTolerado, cambiarPago } from './motor-pagos.js';
const JUEGOS = { freefire: 'Free Fire', bloodstrike: 'Blood Strike', mobilelegends: 'Mobile Legends', roblox: 'Roblox', giftcards: 'Gift Cards' };
const DIAS = 3;
const desde = () => new Date(Date.now() - DIAS * 864e5).toISOString();
const pagoVigente = (valor) => {
  const recibido = Date.parse(valor);
  const ahora = Date.now();
  return Number.isFinite(recibido) && recibido >= ahora - DIAS * 864e5 && recibido <= ahora;
};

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
    return String(b.paso) === 'recargar' ? await recargar(req, res, b) : await buscar(res, b);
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
  const pagos = (await leerDonde('pagos', `referencia=like.*${cinco}&order=recibido.desc&limit=100`, columnas).catch(() => [])) || [];
  // Las referencias usadas se conservan sin fecha de caducidad: un pago gastado nunca renace libre.
  const usados = (await leerDonde('pagos_usados', `referencia=like.*${cinco}&order=usado.desc&limit=100`, 'referencia,usado').catch(() => [])) || [];
  const [pendiente] = (await leerDonde('pagos_solicitudes', `ultimos5=eq.${cinco}&estado=eq.pendiente&order=creado.asc&limit=1`, 'id,juego,paquete,monto,creado').catch(() => [])) || [];
  const hechas = (await leerDonde('recargas', `referencia=eq.${cinco}&creado=gt.${dias}&order=creado.desc`, 'cuenta,paquete,estado,creado').catch(() => [])) || [];
  const libre = pagos.find((p) => p.estado === 'verificado' && pagoVigente(p.recibido)) || null;
  const fueraDeFecha = pagos.some((p) => p.estado === 'verificado' && !pagoVigente(p.recibido));
  return res.status(200).json({ status: 'success', referencia: escrita, ultimos5: cinco, libre, pagos, usados, pendiente: pendiente || null, hechas, fueraDeFecha });
}

/**
 * Paso 2: la recarga, por el camino normal de la tienda (que toma el pago).
 * COMBO (desde 2026-12-01): varios paquetes con UN pago. El MÁS CARO se lleva el pago real por el flujo de
 * siempre; los demás se entregan por el camino de "Hacer de nuevo" (_lib/revision.js → rehacerRevision:
 * no toca pagos y ya está probado), cada uno con su fila en "recargas" (todo visible en Pedidos/Revisión).
 * El guardián del dinero: la SUMA de los paquetes no puede pasarse del pago (máximo MARGEN_RAPIDA_BS de
 * menos, como en las de un solo paquete). Roblox: un paquete por pago (los códigos van separados).
 */
async function recargar(req, res, b) {
  const juego = String(b.juego || '');
  if (!JUEGOS[juego]) return res.status(400).json({ status: 'error', message: 'Elige un juego de la lista.' });
  const nombres = Array.isArray(b.paquetes) && b.paquetes.length
    ? b.paquetes.map((n) => String(n ?? '').trim().slice(0, 100)).filter(Boolean)
    : [String(b.paquete ?? '').trim().slice(0, 100)].filter(Boolean);
  if (!nombres.length) return res.status(400).json({ status: 'error', message: 'Elige el paquete (o los paquetes) de la lista.' });
  if (nombres.length > 5) return res.status(400).json({ status: 'error', message: 'Máximo 5 paquetes por venta.' });
  // Roblox y Gift Cards: UN paquete por pago (cada compra entrega UN código)
  if ((juego === 'roblox' || juego === 'giftcards') && nombres.length > 1) {
    return res.status(409).json({ status: 'error', message: 'En este juego va UN paquete por pago: haz cada código por separado.' });
  }
  // Roblox: el "ID" es el USUARIO de Roblox (letras, números y _). Las demás: ID numérico (+ Zona en ML).
  // Gift Cards: no va a ninguna cuenta (no se pide nada del cliente).
  const id = juego === 'roblox'
    ? String(b.id ?? '').trim()
    : String(b.id ?? '').replace(/\D/g, '');
  const zona = String(b.zona ?? '').replace(/\D/g, '');
  if (juego === 'roblox') {
    if (!/^[A-Za-z0-9_]{2,30}$/.test(id)) return res.status(400).json({ status: 'error', message: 'Escribe el usuario de Roblox del cliente (letras, números y _).' });
  } else if (juego === 'giftcards') {
    // Nada que validar: la gift card no lleva cuenta
  } else {
    if (!/^\d{5,15}$/.test(id)) return res.status(400).json({ status: 'error', message: 'Escribe el ID del jugador (solo números).' });
    if (juego === 'mobilelegends' && !/^\d{1,6}$/.test(zona)) return res.status(400).json({ status: 'error', message: 'Escribe la Zona ID del jugador (el número entre paréntesis).' });
  }
  const escrita = String(b.referencia ?? '').replace(/\D/g, '');
  if (!/^\d{5,30}$/.test(escrita)) return res.status(400).json({ status: 'error', message: 'Falta la referencia del pago.' });
  // WhatsApp del cliente (opcional): queda en la nota del pedido y en el registro de la tienda. Solo
  // celulares venezolanos (0412/0414/0416/0422/0424/0426), como telefonoCliente de _lib/validacion.js
  let telefonoOk = '';
  if (b.telefono !== undefined && b.telefono !== null && String(b.telefono).trim() !== '') {
    let tel = String(b.telefono).replace(/\D/g, '');
    if (tel.startsWith('58')) tel = tel.slice(2);
    if (tel.startsWith('0')) tel = tel.slice(1);
    if (!/^4(12|14|16|22|24|26)\d{7}$/.test(tel)) return res.status(400).json({ status: 'error', message: 'El WhatsApp no parece un celular venezolano (ej. 0414-1234567). Corrígelo o déjalo vacío.' });
    telefonoOk = `+58${tel}`;
  }
  const cinco = escrita.slice(-5);
  const dias = desde();

  // Las revisiones de siempre (COMMON_MISTAKES #20), otra vez EN EL SERVIDOR: en el panel se mostraron,
  // pero el tiempo pasó y el pago pudo usarse entre el buscar y este paso
  const [pendiente] = (await leerDonde('pagos_solicitudes', `ultimos5=eq.${cinco}&estado=eq.pendiente&limit=1`, 'id,paquete').catch(() => [])) || [];
  if (pendiente) return res.status(409).json({ status: 'error', message: `Esa referencia está esperando en "Revisar pagos" (${pendiente.paquete || 'pedido pendiente'}): apruébala ahí, no la recargues por aquí.` });
  const [usado] = (await leerDonde('pagos_usados', `referencia=like.*${cinco}&order=usado.desc&limit=1`, 'referencia,usado').catch(() => [])) || [];
  if (usado) return res.status(409).json({ status: 'error', message: `En los últimos 3 días ya se usó un pago que termina en ${cinco} (${usado.referencia}): casi seguro el cliente ya recargó con él.` });
  const [hecha] = (await leerDonde('recargas', `referencia=eq.${cinco}&estado=in.(completado,en_proceso)&creado=gt.${dias}`, 'cuenta,paquete').catch(() => [])) || [];
  if (hecha) return res.status(409).json({ status: 'error', message: `Ya hay una recarga con esa referencia (${hecha.paquete}, ${hecha.cuenta}): si es el mismo pago, ya se entregó.` });

  // El pago ELEGIDO: si vino la referencia completa (el de la lista del paso 1), EXACTAMENTE ese; con 5
  // dígitos, el más reciente libre. Si hay VARIOS libres con esos dígitos no se elige solo: el paso 1 los
  // hace elegir y este paso lo exige (nadie se queda con el pago de otro sin querer).
  const columnasPago = 'referencia,estado,monto,recibido';
  const libres = async () => (await leerDonde('pagos', `referencia=like.*${cinco}&estado=eq.verificado&recibido=gte.${desde()}&order=recibido.desc`, columnasPago).catch(() => [])) || [];
  let elegido = null;
  if (escrita.length >= 6) {
    const [exacto] = (await leer('pagos', { referencia: escrita }, columnasPago).catch(() => [])) || [];
    if (exacto?.estado === 'verificado' && pagoVigente(exacto.recibido)) {
      elegido = exacto;
    } else if (exacto?.estado === 'verificado') {
      return res.status(409).json({ status: 'error', message: 'Ese pago superó el plazo de 3 días; no se puede usar.' });
    } else if (exacto) {
      return res.status(409).json({ status: 'error', message: `El pago ${exacto.referencia} ya no está libre (está "${exacto.estado}"): no se puede usar otra vez.` });
    } else {
      // Puede ser el otro formato del banco (regla 16): el del sistema termina igual y es el único libre
      const lista = await libres();
      if (lista.length === 1) elegido = lista[0];
      else if (lista.length > 1) return res.status(409).json({ status: 'error', message: `Hay ${lista.length} pagos libres que terminan en ${cinco}: elige uno en la lista del paso 1.` });
    }
  }
  if (!elegido) {
    const lista = await libres();
    if (lista.length > 1) return res.status(409).json({ status: 'error', message: `Hay ${lista.length} pagos libres que terminan en ${cinco}: elige uno en la lista del paso 1 (toca el pago del cliente).` });
    if (lista.length === 1) {
      elegido = lista[0];
    } else {
      const [cualquiera] = (await leerDonde('pagos', `referencia=like.*${cinco}&order=recibido.desc&limit=1`, 'referencia,estado').catch(() => [])) || [];
      return res.status(409).json({ status: 'error', message: cualquiera
        ? `El pago ${cualquiera.referencia} ya no está libre (está "${cualquiera.estado}"): no se puede usar otra vez.`
        : 'No se encontró un pago con esos dígitos en el historial conservado. Verifica la referencia o contacta soporte.' });
    }
  }

  // Precio de CADA paquete: el MISMO catálogo que ve la tienda (precios de Supabase). Nunca un precio del
  // panel. Roblox responde en otro formato ({ precios, stock }, sin "catalogo") y sus agotados no se venden.
  const { cargarJuego } = await import('./juegos/index.js');
  const modulo = await cargarJuego(juego);
  if (!modulo) return res.status(400).json({ status: 'error', message: 'Juego no válido.' });
  const precios = respuestaFalsa();
  await modulo.acciones.precios({ method: 'GET', query: { juego }, headers: {}, body: {}, socket: {} }, precios);
  const cuerpoPrecios = precios.cuerpo || {};
  const delCatalogo = (nombre) => {
    if (juego === 'roblox') {
      const lista = cuerpoPrecios.precios || {};
      const stock = cuerpoPrecios.stock || {};
      if (!(nombre in lista)) return { error: `Ese paquete ya no está en el catálogo: elige otra vez de la lista.` };
      if (stock[nombre] === 'agotado') return { error: `"${nombre}" está agotado (sin códigos): elige otro o carga códigos en el panel.` };
      return { precio: limpiarMontoVES(lista[nombre]) };
    }
    const catalogo = cuerpoPrecios.catalogo || [];
    const item = catalogo.find((p) => String(p.diamantes || p.paquete || '').trim() === nombre);
    if (!item) return { error: 'Ese paquete ya no está en el catálogo: elige otra vez de la lista.' };
    return { precio: limpiarMontoVES(item.precio) };
  };
  if (juego === 'roblox' && !Object.keys(cuerpoPrecios.precios || {}).length) {
    return res.status(503).json({ status: 'error', message: 'No se pudo leer el catálogo de precios. Intenta de nuevo.' });
  }
  if (juego !== 'roblox' && !(cuerpoPrecios.catalogo || []).length) {
    return res.status(503).json({ status: 'error', message: 'No se pudo leer el catálogo de precios. Intenta de nuevo.' });
  }
  const listaPaquetes = [];
  for (const nombre of nombres) {
    const r = delCatalogo(nombre);
    if (r.error) return res.status(400).json({ status: 'error', message: r.error });
    if (!(r.precio > 0)) return res.status(400).json({ status: 'error', message: `"${nombre}" no tiene precio: revísalo en Precios del panel.` });
    listaPaquetes.push({ nombre, precio: r.precio });
  }
  // El MÁS CARO se lleva el pago real (si un extra falla después, el pago ya cubrió lo grande)
  listaPaquetes.sort((a, z) => z.precio - a.precio);
  const principal = listaPaquetes[0];
  const extras = listaPaquetes.slice(1);
  const total = Math.round(listaPaquetes.reduce((s, p) => s + p.precio, 0) * 100) / 100;
  const monto = Number(elegido.monto);
  // El guardián del dinero: la SUMA de todos los paquetes. Hasta MARGEN_RAPIDA_BS (50 Bs) de menos lo
  // asume el dueño (igual que con un solo paquete); más que eso no: quita un paquete o cobra la diferencia.
  if (total > monto + MARGEN_RAPIDA_BS) {
    return res.status(409).json({ status: 'error', message: `Los ${listaPaquetes.length} paquetes suman ${formatearVES(total)} Bs y el pago es de ${formatearVES(monto)} Bs: se pasa por ${formatearVES(total - monto)} Bs (máximo ${MARGEN_RAPIDA_BS} de menos). Quita un paquete o cobra la diferencia.` });
  }

  // Se aparta el pago ELEGIDO para este pedido ANTES de correr la recarga (solo si sigue libre): así, si hay
  // otro pago libre con los mismos 5 dígitos, la tienda no se lleva el más reciente sin querer. La tienda
  // encuentra este por su idPedido (el mismo camino de repetirRecarga: pagos_tomar devuelve repetido = true,
  // que las tiendas ya manejan). Si no se pudo apartar, otro pedido se lo llevó en este instante.
  const idPedido = randomUUID();
  const apartado = await cambiarPago(elegido.referencia, 'en_proceso', { soloSi: 'verificado', idPedido });
  if (!apartado) return res.status(409).json({ status: 'error', message: 'El pago ya no está libre (otro pedido se lo llevó en este instante). Vuelve a buscarlo.' });

  // La recarga, por el camino normal: idPedido nuevo, sin sesión (venta por WhatsApp), con límites fuera
  // (el administrador ya comprobó el pago) y dentro de conHistorial (la fila de "recargas" se guarda sola).
  // La MARCA de la venta ("⚡ Venta rápida por WhatsApp" + el teléfono del cliente) va en la nota del pedido
  // (nota_admin): en Pedidos se ve 📝 al abrir la fila, y si la tienda escribe su propia nota (bloqueo, espera
  // de stock, Roblox pendiente con "ENVIARLO POR WHATSAPP"), esa manda — la marca ya quedó en el log de arriba.
  // Roblox espera { user, producto, referencia }; Gift Cards { producto, referencia }; las demás { id, zona?, paquete }.
  const body = juego === 'roblox'
    ? { user: id, producto: principal.nombre, referencia: cinco, ...(telefonoOk && { telefono: telefonoOk }) }
    : juego === 'giftcards'
      ? { producto: principal.nombre, referencia: cinco, ...(telefonoOk && { telefono: telefonoOk }) }
      : { id, ...(juego === 'mobilelegends' && zona ? { zona } : {}), paquete: principal.nombre, referencia: cinco, ...(telefonoOk && { telefono: telefonoOk }) };
  const req2 = { method: 'POST', query: { juego }, headers: {}, body, socket: {},
    idPedidoForzado: idPedido, usuarioForzado: null, ipForzada: 'venta-ws' };
  const salida = respuestaFalsa();
  const { sinLimites } = await import('./limitador.js');
  let fallo = null;
  try {
    // deficitTolerado: las tiendas aceptan hasta 50 Bs de menos SOLO dentro de esta recarga (el navegador
    // nunca corre aquí: la página y "Revisar pagos" siguen con su margen de ±1 Bs de siempre)
    await deficitTolerado.run(MARGEN_RAPIDA_BS, () => sinLimites.run(true, () => conHistorial(req2, salida, juego, () => {
      notaParaHistorial(`⚡ Venta rápida por WhatsApp${telefonoOk ? ` · ${telefonoOk}` : ''}`);
      return modulo.recargar(req2, salida);
    })));
  } catch (error) {
    fallo = error.message;
    console.error('🚨 recarga rápida: falló la recarga:', error.message);
  }
  const cuerpo = salida.cuerpo || {};
  const exito = !fallo && cuerpo.status === 'success';
  // 202 = la tienda dejó el pago USADO y el pedido en Revisión (Roblox: el código tarda y llega por el
  // aviso; FF/BS/ML: incierto o fallo técnico). Nada que repetir: el pago ya no está libre.
  const enRevision = !fallo && !exito && salida.statusCode === 202;
  // Cómo quedó el pago: la tienda lo tomó (usado / por completar / en espera) o quedó apartado para este
  // pedido si la recarga ni siquiera arrancó (Revisión lo muestra; nunca se libera solo, como siempre).
  const estadoFinal = ((await leer('pagos', { referencia: elegido.referencia }, 'estado').catch(() => [])) || [])[0]?.estado;
  let texto;
  if (fallo) {
    texto = `⚠️ La recarga dio un error inesperado. El pago quedó "${estadoFinal}" para este pedido: revisa el pedido en Revisión antes de repetir.`;
  } else if (exito) {
    texto = (juego === 'roblox' || juego === 'giftcards')
      ? (cuerpo.code ? '✅ Compra hecha: el código está aquí abajo — cópialo y mándaselo al cliente.' : '✅ Compra hecha.')
      : (cuerpo.entrega === 'en_camino' ? '✅ Recarga pedida a Central One: va en camino y se confirma sola en unos minutos.' : '✅ Recarga hecha.');
  } else if (enRevision) {
    texto = juego === 'roblox'
      ? '⏳ El código va en camino: Central One lo manda solo y queda en el pedido (Panel → Roblox → entregados). El pago ya quedó usado: no hay que repetir nada.'
      : juego === 'giftcards'
        ? '⏳ El código va en camino: Central One lo manda solo y queda en el pedido (Panel → Pedidos, nota "ENVIARLO POR WHATSAPP"). El pago ya quedó usado: no hay que repetir nada.'
        : '⏳ El pago quedó usado y la recarga quedó en Revisión (sin confirmación del proveedor o fallo técnico). No la repitas: está en Panel → Revisión.';
  } else if (cuerpo.agotado) {
    texto = '⚠️ El paquete se acaba de agotar y el pago quedó LIBRE: elige otro paquete y vuelve a intentar.';
  } else if (cuerpo.insuficiente) {
    texto = '⚠️ El pago no alcanzó (el precio cambió de justo): el pago quedó "Por completar". Cobra la diferencia y usa "Completar pago" del cliente, o revisa el pedido.';
  } else {
    texto = `⚠️ La recarga no salió: ${String(cuerpo.message || 'sin detalle').slice(0, 200)}${estadoFinal === 'en_proceso' ? ' El pago quedó apartado para este pedido: revisa el pedido en Revisión.' : ' Revisa el pedido en Revisión.'}`;
  }
  console.info(`⚡ recarga rápida: ${JUEGOS[juego]} · ${principal.nombre}${extras.length ? ` + ${extras.length} paquete(s)` : ''} · ID ${id} con ${elegido.referencia} → ${exito ? 'ok' : enRevision ? 'en revisión' : `no salió (${fallo || cuerpo.message || cuerpo.status || '?'})`}`);

  // LOS DEMÁS PAQUETES del combo: entrega directa por el camino de "Hacer de nuevo" (_lib/revision.js):
  // no toca pagos (el pago ya lo consumió el principal) y ya está probado. Cada uno con su fila en
  // "recargas" (nace "en revisión" y rehacer la pasa a "en proceso" al pedir a Central One; el aviso la
  // completa). Si uno falla, su fila queda en Revisión con la nota: nada se pierde y nada se repite.
  const resultados = [];
  if (extras.length && (exito || enRevision)) {
    const { rehacerRevision } = await import('./revision.js');
    for (const extra of extras) {
      const idExtra = randomUUID();
      const cuenta = juego === 'mobilelegends' ? `ID ${id} (${zona})` : `ID ${id}`;
      await guardar('recargas', {
        id_pedido: idExtra, usuario: null, juego, cuenta, id_jugador: id,
        ...(juego === 'mobilelegends' && zona ? { zona } : {}),
        paquete: extra.nombre, precio: extra.precio, referencia: cinco, estado: 'en_revision',
        nota_admin: `⚡ Venta rápida por WhatsApp${telefonoOk ? ` · ${telefonoOk}` : ''} · paquete extra (pago …${cinco}, junto con el pedido ${idPedido})`.slice(0, 500),
        actualizado: new Date().toISOString(),
      }, 'id_pedido').catch((error) => console.error('⚠️ recarga rápida: no se pudo guardar el paquete extra:', error.message));
      const rExtra = respuestaFalsa();
      let errorExtra = null;
      try {
        // Con las cabeceras del administrador (esAdminToken): el mismo "Hacer de nuevo" del panel
        await rehacerRevision({ method: 'POST', headers: req.headers, body: { idPedido: idExtra }, socket: {} }, rExtra);
      } catch (error) {
        errorExtra = error.message;
        console.error('🚨 recarga rápida: falló el paquete extra:', error.message);
      }
      const cuerpoExtra = rExtra.cuerpo || {};
      const okExtra = !errorExtra && cuerpoExtra.status === 'success';
      const referencias = Array.isArray(cuerpoExtra.hechos) ? cuerpoExtra.hechos.map((h) => h.referencia).filter(Boolean).join(', ') : '';
      resultados.push(okExtra
        ? `✅ ${extra.nombre}: pedido a Central One${referencias ? ` (${referencias})` : ''}, se confirma solo.`
        : `⚠️ ${extra.nombre}: no se pidió (${errorExtra || cuerpoExtra.message || 'sin detalle'}). Quedó en Revisión: usa "Hacer de nuevo".`);
    }
  }
  if (resultados.length) texto += `\n${resultados.join('\n')}`;
  if (extras.length) {
    texto += `\nTotal de la venta: ${formatearVES(total)} Bs de un pago de ${formatearVES(monto)}${total <= monto ? ` (sobran ${formatearVES(monto - total)})` : ` (tú pones ${formatearVES(total - monto)})`}.`;
  }
  // Roblox o Gift Cards entregados: el código es la recarga — se le da al administrador
  const codigo = (juego === 'roblox' || juego === 'giftcards') && exito && cuerpo.code ? String(cuerpo.code).slice(0, 120) : '';
  return res.status(200).json({ status: 'success', recarga: texto, ok: exito || enRevision, ...(codigo && { codigo }) });
}
