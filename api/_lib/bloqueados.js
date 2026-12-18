// IDS BLOQUEADOS (desde 2026-12-17, decisión del dueño): si una recarga llega con uno de estos IDs de
// jugador, NO se entrega nada. El pago se toma y se marca "Usado" (se consume igual que en una compra
// normal) y al cliente se le responde éxito para que no sepa que está bloqueado.
// La lista vive en Supabase: configuracion "ids_bloqueados" (privada), editable en el panel
// admin.html → Clientes → Bloqueados (copia de 30 s aquí; si Supabase falla, vale la última copia leída).
// El pedido queda en la tabla `recargas` con estado "problema" (motivo_fallo "id_bloqueado"):
//   - el dueño lo ve en el panel (Revisión) con la nota_admin "🚫 ID bloqueado…";
//   - el cliente NO lo ve (consultar-ordenes y el perfil ocultan los pedidos "problema").
// Solo cubre el flujo público de api/recargar.js (sin ?accion): las herramientas del administrador
// (recarga rápida, aprobar pagos) y Binance siguen su camino normal.
import { randomUUID } from 'node:crypto';
import { tomarPago, cambiarPago } from './motor-pagos.js';
import { guardar, usuarioDelToken, supabaseActivo, leer } from './supabase.js';
import { conCache } from './externo.js';
import { tokenDe } from './historial.js';

const ID_VALIDO = /^\d{5,15}$/;

/** Lista del panel (configuracion "ids_bloqueados"): copia de 30 s, respaldo de 24 h si Supabase falla. */
async function idsDelPanel() {
  if (!supabaseActivo()) return [];
  const { datos } = await conCache('bloqueados:ids', async () => {
    const filas = await leer('configuracion', { clave: 'ids_bloqueados' }, 'valor');
    const valor = Array.isArray(filas) && filas[0] ? filas[0].valor : null;
    return Array.isArray(valor) ? [...new Set(valor.map((v) => String(v ?? '').trim()).filter((v) => ID_VALIDO.test(v)))] : [];
  }, { frescoMs: 30_000, respaldoMs: 24 * 60 * 60_000, esValido: (d) => Array.isArray(d) });
  return Array.isArray(datos) ? datos : [];
}

/** ¿El body de la recarga trae un ID de jugador bloqueado? */
export async function idBloqueado(body) {
  const id = String(body?.id ?? '').trim();
  if (!id) return false;
  try {
    return (await idsDelPanel()).includes(id);
  } catch (error) {
    // Sin lista legible no se bloquea a nadie por error (la recarga sigue su camino normal)
    console.error('⚠️ bloqueados: no se pudo leer la lista de Supabase:', error.message);
    return false;
  }
}

/**
 * Consume el pago y responde como si la recarga se hubiera hecho. Devuelve la respuesta (res.json)
 * para que api/recargar.js la use en lugar de llamar a la tienda.
 */
export async function recargaBloqueada(req, res, juego) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const id = String(body.id ?? '').trim();
  const referencia = String(body.referencia ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(referencia)) {
    return res.status(400).json({ status: 'error', message: 'Datos con formato inválido. Revisa tu ID y los 6 dígitos de la referencia.' });
  }

  const idPedido = randomUUID();
  // precio 0: cualquier monto "alcanza" (el pago se consume sin importar cuánto llegó).
  // sinSolicitud: si la referencia no existe, NUNCA se anota en "Revisar pagos" (no se le aprueba a mano).
  const pago = await tomarPago(referencia, idPedido, juego, 0, { sinSolicitud: true });
  if (!pago.encontrado) {
    return res.status(400).json({ status: 'error', message: pago.message || 'Pago no encontrado o ya utilizado.' });
  }

  // 🔥 El pago queda "Usado": nadie más puede usarlo y no se entrega ninguna recarga
  const usado = await cambiarPago(pago.referencia, 'usado', { idPedido });
  if (!usado) console.error(`🚫 bloqueados: no se pudo marcar "Usado" la referencia ${pago.referencia} (pedido ${idPedido})`);

  // Registro para el dueño (estado "problema": oculto en el perfil y en "Consulta tus últimas recargas")
  try {
    const token = tokenDe(req);
    const usuario = token ? await usuarioDelToken(token).catch(() => null) : null;
    const zona = juego === 'mobilelegends' ? String(body.zona ?? '').slice(0, 10) : '';
    await guardar('recargas', {
      id_pedido: idPedido,
      usuario,
      juego,
      cuenta: `ID ${id}${zona ? ` (${zona})` : ''}`.slice(0, 60),
      id_jugador: id.slice(0, 30),
      ...(zona && { zona }),
      paquete: String(body.paquete ?? body.producto ?? '').slice(0, 80),
      precio: Number(pago.monto) > 0 ? Math.round(Number(pago.monto) * 100) / 100 : null,
      referencia: String(pago.referencia).slice(-6),
      estado: 'problema',
      motivo_fallo: 'id_bloqueado',
      nota_admin: `🚫 ID bloqueado (estafa): el pago …${String(pago.referencia).slice(-6)} quedó "Usado" y la recarga NO se envió. NO entregar ni devolver el pago.`,
      actualizado: new Date().toISOString(),
    }, 'id_pedido');
  } catch (error) {
    console.error('⚠️ bloqueados: no se pudo guardar el pedido en "recargas":', error.message);
  }

  console.warn(`🚫 Recarga bloqueada por estafa: ID ${id} (${juego}), pedido ${idPedido}, pago …${referencia} marcado "Usado". NO se entregó.`);
  // Al cliente se le responde éxito (igual que una recarga normal) para que no sepa del bloqueo
  return res.status(200).json({ status: 'success', message: 'Recarga procesada exitosamente con Level Up Bot.' });
}
