// =========================================================================
// Panel → Códigos: "🔎 Buscar código" de un pedido de código que quedó sin él
// (el cliente no lo vio en pantalla, el aviso llegó sin código o la fila se guardó antes del arreglo).
//   POST /api/juego?accion=codigo_buscar { idPedido }  → solo administrador.
// Busca el pedido en Central One (GET /orders, por la nota "Level Up <idPedido>" o la Idempotency-Key)
// y lee su código (leerCodigos, permiso codes:read). Si lo encuentra, lo guarda en recargas.codigo:
// el cliente lo ve en su perfil y el administrador en la pestaña Códigos. El pago NO se toca.
// =========================================================================
import { leer, actualizar, esAdminToken, supabaseActivo } from './supabase.js';
import { tokenDe } from './historial.js';
import { leerCodigos, llaveJuegosNuevos } from './centralone.js';
import { pedidosDe } from './revision.js';

const ID_PEDIDO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Tiendas que entregan código (todas compran con la llave de los juegos nuevos, que prefiere roblox_nuevo)
const JUEGOS_CODIGO = new Set(['roblox', 'giftcards', 'tiktok', 'pubgmobile', 'honorofkings']);
const ENTREGADOS = new Set(['completed', 'delivered']);
const ABIERTOS = new Set(['pendiente', 'en_proceso', 'en_revision']);

export async function buscarCodigo(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'Supabase no está configurado.' });
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const idPedido = String(req.body?.idPedido || '').trim();
  if (!ID_PEDIDO.test(idPedido)) return res.status(400).json({ status: 'error', message: 'Pedido inválido.' });
  const [recarga] = (await leer('recargas', { id_pedido: idPedido }, 'id_pedido,juego,paquete,estado,codigo,creado').catch(() => [])) || [];
  if (!recarga) return res.status(404).json({ status: 'error', message: 'No existe ese pedido.' });
  if (!JUEGOS_CODIGO.has(recarga.juego)) {
    return res.status(400).json({ status: 'error', message: 'Este pedido no es de un producto con código.' });
  }
  // Ya lo tiene (lo entregó la tienda o el webhook): se devuelve sin gastar una lectura de Central One.
  if (recarga.codigo) return res.status(200).json({ status: 'success', codigo: recarga.codigo, yaGuardado: true });
  const apiKey = String(llaveJuegosNuevos() || '').trim();
  if (!apiKey) return res.status(503).json({ status: 'error', message: 'Falta la llave de Central One en Vercel.' });
  try {
    const creado = Date.parse(recarga.creado || '') || Date.now();
    const pedidos = await pedidosDe(apiKey, idPedido, { desde: creado - 3600_000 });
    if (!pedidos.length) {
      return res.status(404).json({ status: 'error', message: 'Central One no muestra ningún pedido para esta recarga (la lista solo cubre los ~400 más recientes).' });
    }
    for (const p of pedidos) {
      const r = await leerCodigos(apiKey, p.referencia).catch(() => ({}));
      if (r.sinPermiso) return res.status(503).json({ status: 'error', message: 'La llave de Central One no tiene el permiso codes:read.' });
      if (!r.codigo) continue;
      // Se guarda en el pedido: sale en el perfil del cliente y en la pestaña Códigos del panel.
      // Si Central One ya lo entregó y el pedido sigue abierto, se pasa a "completado" (da las fichas).
      const cambios = {
        codigo: r.codigo.slice(0, 80),
        nota_admin: `🔎 Código recuperado desde el panel (${p.referencia})`.slice(0, 500),
        actualizado: new Date().toISOString(),
      };
      if (ENTREGADOS.has(p.estado) && ABIERTOS.has(recarga.estado)) cambios.estado = 'completado';
      await actualizar('recargas', `id_pedido=eq.${encodeURIComponent(idPedido)}`, cambios, 'id_pedido').catch((e) =>
        console.error(`⚠️ codigo_buscar: no se pudo guardar el código del pedido ${idPedido}: ${e.message}`));
      console.info(`✅ codigo_buscar: código recuperado para el pedido ${idPedido} (${recarga.juego})`);
      return res.status(200).json({ status: 'success', codigo: r.codigo, estadoPedido: p.estado });
    }
    const estados = [...new Set(pedidos.map((p) => p.estado))].join(', ');
    return res.status(200).json({ status: 'error', message: `El pedido existe en Central One (${estados || 'sin estado'}) pero todavía no tiene código disponible.` });
  } catch (error) {
    console.error(`⚠️ codigo_buscar (${idPedido}): ${error.message}`);
    return res.status(502).json({ status: 'error', message: 'No se pudo consultar Central One. Intenta de nuevo en un momento.' });
  }
}
