// SORTEO DE VIDEOS (2 ganadores × 560 diamantes). El participante pega el enlace público de su
// video; se guarda en Supabase (sorteo_videos) ligado a su cuenta. Requiere sesión.
import { supabaseActivo, rpc, esAdminToken, usuarioDelToken } from './supabase.js';
import { tokenDe } from './historial.js';
import { obtenerIp, permitirUso } from './limitador.js';

export async function participar(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  if (!supabaseActivo()) return res.status(503).json({ status: 'error', message: 'El sorteo no está disponible ahora.' });
  const usuario = await usuarioDelToken(tokenDe(req));
  if (!usuario) return res.status(401).json({ status: 'error', message: 'Entra con tu cuenta para participar en el evento.', login: true });
  const espera = await permitirUso(`sorteo:${usuario}`);
  if (espera > 0) return res.status(429).json({ status: 'error', message: `Espera ${espera} minutos antes de otro envío.` });
  const b = req.body || {};
  const r = await rpc('sorteo_participar', { p_enlace: String(b.enlace ?? ''), p_contacto: String(b.contacto ?? '').slice(0, 60), p_usuario: usuario });
  if (r?.status !== 'success') return res.status(400).json({ status: 'error', message: r?.message || 'No se pudo registrar.' });
  return res.status(200).json({ status: 'success', red: r.red, message: '¡Listo! Tu video ya está participando. Mucha suerte 🍀' });
}

export async function adminLista(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const filas = await rpc('sorteo_admin_lista', {});
  return res.status(200).json({ status: 'success', videos: Array.isArray(filas) ? filas : [] });
}

export async function adminGanador(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await esAdminToken(tokenDe(req)))) return res.status(403).json({ status: 'error', message: 'Solo el administrador.' });
  const id = Number(req.body?.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ status: 'error', message: 'Participación inválida.' });
  await rpc('sorteo_admin_ganador', { p_id: id, p_ganador: req.body?.ganador === true });
  return res.status(200).json({ status: 'success' });
}
