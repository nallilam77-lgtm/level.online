// Lectura pública y breve en caché de la cuenta de Pago Móvil que ven las tiendas.
import { supabaseActivo, leer } from './supabase.js';

const CACHE_MS = 30_000;
let guardado = null;
let cargado = false;
let vence = 0;
let enCurso = null;

async function valorPagoMovil() {
  if (!supabaseActivo()) return null;
  const [fila] = (await leer('configuracion', { clave: 'pago_movil' }, 'valor')) || [];
  return fila?.valor || null;
}

export async function pagoMovil(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ status: 'error', message: 'Método no permitido.' });
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30');
  if (cargado && Date.now() < vence) return res.status(200).json({ status: 'success', datos: guardado });
  if (!enCurso) {
    enCurso = valorPagoMovil().then((datos) => {
      guardado = datos;
      cargado = true;
      vence = Date.now() + CACHE_MS;
      return datos;
    }).finally(() => { enCurso = null; });
  }
  try {
    return res.status(200).json({ status: 'success', datos: await enCurso });
  } catch (error) {
    console.error('⚠️ pago-movil: no se pudo leer la configuración pública:', error.message);
    return res.status(503).json({ status: 'error', message: 'No se pudieron cargar los datos de pago.' });
  }
}
