// RECARGA RÁPIDA (desde 2026-11-30): ventas por WhatsApp (o por teléfono) con los MISMOS pagos que cobra la
// página. Va en recargar.js por sus 180 s (la recarga corre por el camino NORMAL). Solo el administrador
// (esAdminToken: el token de Google de admin.html). Dos pasos, cada uno en una llamada:
//   paso "buscar":   { referencia } (los últimos 5 del cliente o la completa) → cómo está ese pago ANTES de
//                    tocar nada: libre en "pagos", usado (pagos / pagos_usados), una solicitud pendiente en
//                    "Revisar pagos" o recargas ya hechas con esos 5 dígitos (las 4 revisiones de
//                    COMMON_MISTAKES #20). No cambia nada: solo informa.
//   paso "recargar": { referencia, juego, id, zona?, paquete } → vuelve a comprobar TODO en el servidor y repite
//                    la recarga por el camino normal (conHistorial + juego.recargar, idPedido nuevo): la tienda
//                    toma el pago con pagos_tomar, valida el ID, compra en Central One y guarda el pedido
//                    (en "recargas", sin sesión: el cliente lo ve en "Consulta tus últimas recargas" con su ID).
//                    El pago ELEGIDO se aparta ANTES con pagos_cambiar (solo si sigue libre): si hay otro libre
//                    con los mismos 5 dígitos, la tienda no se lleva el más reciente sin querer (lo encuentra
//                    por su idPedido, el mismo camino de repetirRecarga). Si algo falla, queda en Revisión como
//                    cualquier recarga: nunca se pierde ni se repite.
// Fase 1: Free Fire, Blood Strike y Mobile Legends (las automáticas de Central One). Roblox y las manuales no.
import { randomUUID } from 'node:crypto';
import { supabaseActivo, leer, leerDonde, esAdminToken } from './supabase.js';
import { tokenDe, conHistorial, notaParaHistorial } from './historial.js';
import { limpiarMontoVES, formatearVES } from './recarga-comun.js';
import { MARGEN_BS, cambiarPago } from './motor-pagos.js';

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
  const [usado] = (await leerDonde('pagos_usados', `referencia=like.*${cinco}&usado=gt.${dias}`, 'referencia').catch(() => [])) || [];
  if (usado) return res.status(409).json({ status: 'error', message: `En los últimos 3 días ya se usó un pago que termina en ${cinco} (${usado.referencia}): casi seguro el cliente ya recargó con él.` });
  const [hecha] = (await leerDonde('recargas', `referencia=eq.${cinco}&estado=in.(completado,en_proceso)&creado=gt.${dias}`, 'cuenta,paquete').catch(() => [])) || [];
  if (hecha) return res.status(409).json({ status: 'error', message: `Ya hay una recarga con esa referencia (${hecha.paquete}, ${hecha.cuenta}): si es el mismo pago, ya se entregó.` });

  // El pago ELEGIDO: si vino la referencia completa (el de la lista del paso 1), EXACTAMENTE ese; con 5
  // dígitos, el más reciente libre. Si hay VARIOS libres con esos dígitos no se elige solo: el paso 1 los
  // hace elegir y este paso lo exige (nadie se queda con el pago de otro sin querer).
  const columnasPago = 'referencia,estado,monto,recibido';
  const libres = async () => (await leerDonde('pagos', `referencia=like.*${cinco}&estado=eq.verificado&recibido=gt.${dias}&order=recibido.desc`, columnasPago).catch(() => [])) || [];
  let elegido = null;
  if (escrita.length >= 6) {
    const [exacto] = (await leer('pagos', { referencia: escrita }, columnasPago).catch(() => [])) || [];
    if (exacto?.estado === 'verificado') {
      elegido = exacto;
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
      const [cualquiera] = (await leerDonde('pagos', `referencia=like.*${cinco}&recibido=gt.${dias}&order=recibido.desc`, 'referencia,estado').catch(() => [])) || [];
      return res.status(409).json({ status: 'error', message: cualquiera
        ? `El pago ${cualquiera.referencia} ya no está libre (está "${cualquiera.estado}"): no se puede usar otra vez.`
        : 'Ese pago ya no está (se borra al día siguiente de usarse). Vuelve a buscarlo.' });
    }
  }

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
  if (Number(elegido.monto) < precio - MARGEN_BS) {
    return res.status(409).json({ status: 'error', message: `El pago (${formatearVES(Number(elegido.monto))} Bs) no alcanza para ${paquete} (${formatearVES(precio)} Bs): elige un paquete de su monto.` });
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
  // de stock), esa manda — la marca ya quedó en el log de arriba.
  const body = { id, ...(juego === 'mobilelegends' && zona ? { zona } : {}), paquete, referencia: cinco, ...(telefonoOk && { telefono: telefonoOk }) };
  const req2 = { method: 'POST', query: { juego }, headers: {}, body, socket: {},
    idPedidoForzado: idPedido, usuarioForzado: null, ipForzada: 'venta-ws' };
  const salida = respuestaFalsa();
  const { sinLimites } = await import('./limitador.js');
  let fallo = null;
  try {
    await sinLimites.run(true, () => conHistorial(req2, salida, juego, () => {
      notaParaHistorial(`⚡ Venta rápida por WhatsApp${telefonoOk ? ` · ${telefonoOk}` : ''}`);
      return modulo.recargar(req2, salida);
    }));
  } catch (error) {
    fallo = error.message;
    console.error('🚨 recarga rápida: falló la recarga:', error.message);
  }
  const cuerpo = salida.cuerpo || {};
  const exito = !fallo && cuerpo.status === 'success';
  // Cómo quedó el pago: la tienda lo tomó (usado / por completar / en espera) o quedó apartado para este
  // pedido si la recarga ni siquiera arrancó (Revisión lo muestra; nunca se libera solo, como siempre).
  const estadoFinal = ((await leer('pagos', { referencia: elegido.referencia }, 'estado').catch(() => [])) || [])[0]?.estado;
  const texto = fallo
    ? `⚠️ La recarga dio un error inesperado. El pago quedó "${estadoFinal}" para este pedido: revisa el pedido en Revisión antes de repetir.`
    : cuerpo.status === 'success'
      ? (cuerpo.entrega === 'en_camino' ? '✅ Recarga pedida a Central One: va en camino y se confirma sola en unos minutos.' : '✅ Recarga hecha.')
      : cuerpo.insuficiente
        ? '⚠️ El pago no alcanzó (el precio cambió de justo): el pago quedó "Por completar". Cobra la diferencia y usa "Completar pago" del cliente, o revisa el pedido.'
        : `⚠️ La recarga no salió: ${String(cuerpo.message || 'sin detalle').slice(0, 200)}${estadoFinal === 'en_proceso' ? ' El pago quedó apartado para este pedido: revisa el pedido en Revisión.' : ' Revisa el pedido en Revisión.'}`;
  console.info(`⚡ recarga rápida: ${JUEGOS[juego]} · ${paquete} · ID ${id} con ${elegido.referencia} → ${exito ? 'ok' : `no salió (${fallo || cuerpo.message || cuerpo.status || '?'})`}`);
  return res.status(200).json({ status: 'success', recarga: texto, ok: exito });
}
