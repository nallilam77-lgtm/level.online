// TEMPORAL (2026-12-11): sincroniza la copia del catálogo de Central One de un juego (p. ej. roblox)
// para que los precios manuales puedan pasar a calculados con la ganancia vigente. Se elimina tras usarlo.
import { timingSafeEqual } from 'node:crypto';
import { actualizarCatalogo } from './_lib/precios.js';

const misma = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  const clave = String(process.env.MACRODROID_CLAVE_VERCEL || '').trim();
  if (!clave || !misma(String(req.body?.clave || '').trim(), clave)) return res.status(401).json({ status: 'error', message: 'Clave inválida.' });
  const juego = String(req.body?.juego || '');
  if (!['roblox', 'giftcards', 'freefire', 'bloodstrike', 'mobilelegends'].includes(juego)) return res.status(400).json({ status: 'error', message: 'Juego no permitido.' });
  try {
    const r = await actualizarCatalogo(juego);
    return res.status(200).json({ status: 'success', ...r });
  } catch (e) {
    return res.status(503).json({ status: 'error', message: e.message });
  }
}
