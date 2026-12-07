// Registro agregado de errores técnicos para el Panel → Control.
// No guarda requests, cabeceras, referencias completas, teléfonos, IDs ni stack traces.
import { waitUntil } from '@vercel/functions';
import { supabaseActivo, rpc } from './supabase.js';

const CATEGORIAS = new Set([
  'supabase', 'apps_script', 'centralone', 'gemini', 'webhook', 'recarga', 'proveedor', 'config', 'interna',
]);
let rpcNoDisponibleHasta = 0;
let ultimoAviso = 0;

function textoSeguro(valor, max, respaldo = '') {
  let texto = String(valor ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  texto = texto
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [secreto]')
    .replace(/\b(api[_-]?key|token|secret|password)\b\s*[:=]\s*[^,\s]+/gi, '$1=[secreto]')
    .replace(/([?&](?:api_key|token|secret|signature|authorization)=)[^&\s]+/gi, '$1[secreto]')
    .replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+\b/gi, '[secreto]')
    .replace(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[secreto]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[secreto]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
    .replace(/\b(?:ff|ml|rbx|gft|man)-[A-Za-z0-9_-]{8,}\b/gi, '[pedido]')
    .replace(/\b(id|jugador|cuenta|usuario|pedido)\s*[:=]\s*[A-Za-z0-9_-]{4,}\b/gi, '$1 [id]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[correo]')
    .replace(/\+?\d[\d\s().-]{6,}\d/g, '[número]')
    .replace(/\b\d{5,30}\b/g, '[número]');
  return texto.slice(0, max) || respaldo;
}

function endpointSeguro(valor) {
  return textoSeguro(valor, 80, 'api/desconocida').replace(/[^A-Za-z0-9_./-]/g, '_').slice(0, 80);
}

function eventoSeguro({ endpoint, fase = 'general', categoria = 'interna', codigoHttp = null, mensaje }) {
  const codigo = Number.isInteger(Number(codigoHttp)) && Number(codigoHttp) >= 0 && Number(codigoHttp) <= 599
    ? Number(codigoHttp) : null;
  return {
    endpoint: endpointSeguro(endpoint),
    fase: textoSeguro(fase, 100, 'general'),
    categoria: CATEGORIAS.has(categoria) ? categoria : 'interna',
    codigoHttp: codigo,
    mensaje: textoSeguro(mensaje, 400, 'Error sin detalle'),
    version: textoSeguro(process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID, 80, 'local'),
  };
}

/** Guarda el evento ya redactado. Se exporta para que supabase.js lo ejecute dentro de un waitUntil único. */
export async function guardarErrorRuntime(evento) {
  if (!supabaseActivo() || Date.now() < rpcNoDisponibleHasta) return;
  try {
    await rpc('registrar_error_runtime', { p_evento: eventoSeguro(evento) });
  } catch (error) {
    if (/Supabase 404|PGRST202/.test(error.message)) rpcNoDisponibleHasta = Date.now() + 60_000;
    if (Date.now() - ultimoAviso > 60_000) {
      ultimoAviso = Date.now();
      console.warn('⚠️ errores-runtime: no se pudo guardar el diagnóstico:', error.message);
    }
  }
}

/**
 * Registra sin frenar la respuesta. Si Supabase no está disponible, los logs de Vercel siguen siendo
 * el respaldo; nunca se almacena el error crudo ni información de la compra.
 */
export function registrarErrorRuntime(evento) {
  if (!supabaseActivo() || Date.now() < rpcNoDisponibleHasta) return;
  try {
    waitUntil(guardarErrorRuntime(evento));
  } catch { /* fuera del ciclo de una función de Vercel: conservar el flujo principal */ }
}
