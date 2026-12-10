// TEMPORAL (2026-12-10): recupera el código de un pedido de Central One cuyo código no quedó guardado
// (p. ej. pedidos de TikTok anteriores al arreglo del webhook). Se elimina después de usarlo.
// Protegido con la misma clave de MacroDroid; no expone nada sin ella.
import { timingSafeEqual } from 'node:crypto';
import { supabaseActivo, leer, actualizar } from './_lib/supabase.js';
import { leerCodigos, llaveJuegosNuevos } from './_lib/centralone.js';

const URL_ORDENES = 'https://portal.centraloneglobal.com/api/v1/orders';
const misma = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  const clave = String(process.env.MACRODROID_CLAVE_VERCEL || '').trim();
  if (!clave || !misma(String(req.body?.clave || '').trim(), clave)) return res.status(401).json({ status: 'error', message: 'Clave inválida.' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'Supabase no configurado.' });
  const idPedido = String(req.body?.idPedido || '').trim();
  if (!/^[0-9a-f-]{36}$/i.test(idPedido)) return res.status(400).json({ status: 'error', message: 'idPedido inválido.' });
  const [row] = (await leer('recargas', { id_pedido: idPedido }, 'id_pedido,juego,estado,codigo').catch(() => [])) || [];
  if (!row) return res.status(404).json({ status: 'error', message: 'No existe ese pedido.' });
  if (row.codigo) return res.status(200).json({ status: 'success', codigo: row.codigo, yaEstaba: true });
  const apiKey = String(llaveJuegosNuevos() || '').trim();
  if (!apiKey) return res.status(503).json({ status: 'error', message: 'Falta llave de Central One.' });
  let orden = null; let cursor = ''; let vistos = 0; let paginas = 0; let claves = [];
  // Filtro directo por Idempotency-Key si la API lo soporta (TikTok usa ngc-tt-<id>).
  for (const pref of ['ngc-tt-', 'ng-tt-', 'ngc-rbxid-', 'ng-rbxid-']) {
    const rf = await fetch(`${URL_ORDENES}?limit=10&idempotency_key=${encodeURIComponent(pref + idPedido)}`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(9000) }).catch(() => null);
    if (rf && rf.ok) {
      const df = await rf.json().catch(() => null);
      const it = Array.isArray(df?.orders) ? df.orders : [];
      orden = it.find((o) => String(o?.idempotency_key || '').includes(idPedido) || String(o?.reseller_note || '').includes(idPedido)) || null;
      if (orden) break;
    }
  }
  for (let pagina = 0; pagina < 20 && !orden; pagina++) {
    paginas = pagina + 1;
    const url = `${URL_ORDENES}?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(9000) }).catch(() => null);
    if (!r || !r.ok) break;
    const d = await r.json().catch(() => null);
    if (pagina === 0) claves = Object.keys(d || {});
    const items = Array.isArray(d?.orders) ? d.orders : [];
    vistos += items.length;
    if (pagina === 0) claves = { raiz: Object.keys(d || {}), orden: Object.keys(items[0] || {}), muestras: items.slice(0, 3).map((o) => String(o?.idempotency_key || '')) };
    orden = items.find((o) => String(o?.idempotency_key || '').includes(idPedido) || String(o?.reseller_note || '').includes(idPedido)) || null;
    cursor = String(d?.next_cursor || d?.cursor || d?.meta?.next_cursor || d?.pagination?.next_cursor || '');
    if (!cursor || !items.length) break;
  }
  if (!orden) return res.status(404).json({ status: 'error', message: 'No se encontró el pedido en Central One.', paginas, vistos, claves });
  const { codigo, sinPermiso } = await leerCodigos(apiKey, orden.id).catch(() => ({}));
  if (sinPermiso) return res.status(503).json({ status: 'error', message: 'La llave no tiene codes:read.' });
  if (!codigo) return res.status(200).json({ status: 'error', message: 'Central One aún no reporta código para ese pedido.', orden: orden.reference_code });
  await actualizar('recargas', `id_pedido=eq.${encodeURIComponent(idPedido)}`, {
    codigo: codigo.slice(0, 80), estado: 'completado',
    nota_admin: `📲 Código recuperado de Central One (${orden.reference_code}); enviarlo al cliente si no lo vio`.slice(0, 500),
    actualizado: new Date().toISOString(),
  });
  return res.status(200).json({ status: 'success', codigo, orden: orden.reference_code });
}
