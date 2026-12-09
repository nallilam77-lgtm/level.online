// EVENTOS (sorteos y promociones). El inicio muestra el anuncio; /eventos.html el detalle y el
// formulario. El admin crea/edita eventos y sube la imagen al bucket público "eventos".
import { supabaseActivo, rpc, esAdminToken } from './supabase.js';
import { tokenDe } from './historial.js';

export async function activos(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!supabaseActivo()) return res.status(200).json({ status: 'success', eventos: [] });
  const filas = await rpc('eventos_activos', {});
  return res.status(200).json({ status: 'success', eventos: Array.isArray(filas) ? filas : [] });
}

export async function adminLista(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const filas = await rpc('eventos_admin_lista', {});
  return res.status(200).json({ status: 'success', eventos: Array.isArray(filas) ? filas : [] });
}

export async function adminGuardar(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const b = req.body || {};
  const r = await rpc('eventos_admin_guardar', {
    p_id: b.id ? Number(b.id) : null,
    p_titulo: String(b.titulo ?? ''), p_descripcion: String(b.descripcion ?? '').slice(0, 2000),
    p_premio: String(b.premio ?? '').slice(0, 200), p_imagen: String(b.imagen ?? '').slice(0, 500),
    p_tipo: String(b.tipo ?? 'sorteo'), p_activo: b.activo !== false,
  });
  if (r?.status !== 'success') return res.status(400).json({ status: 'error', message: r?.message || 'No se pudo guardar.' });
  return res.status(200).json({ status: 'success', id: r.id });
}
