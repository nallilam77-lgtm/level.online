// =========================================================================
// NOTIFICACIONES WEB PUSH de Arena y soporte. Las llaves VAPID están en Supabase Vault
// (vapid_publica / vapid_privada, por arena_secretos()); cada función usa su propia tabla de suscripciones.
// Los endpoints expirados (404/410) se borran. Nunca lanza: una notificación no debe frenar otros flujos.
// =========================================================================
import webpush from 'web-push';
import { rpc, leerDonde, borrar } from './supabase.js';
import { secretosArena } from './arena-secretos.js';

const ASUNTO = 'https://www.levelupstore.online';

export async function llavePublicaPush() {
  const s = await secretosArena();
  return s.vapid_publica || '';
}

export async function avisar(usuarios, { titulo, texto, url = '/arena.html', etiqueta }) {
  const lista = [...new Set((usuarios || []).filter((u) => /^[0-9a-f-]{36}$/i.test(String(u))))];
  if (!lista.length) return 0;
  try {
    const s = await secretosArena();
    if (!s.vapid_publica || !s.vapid_privada) return 0;
    const suscripciones = await rpc('arena_push_de', { p_usuarios: lista });
    return await enviarSuscripciones(suscripciones, s, { titulo, texto, url, etiqueta }, (x) =>
      rpc('arena_push_borrar', { p_endpoint: x.endpoint }));
  } catch (error) {
    console.warn('⚠️ push: no se pudieron mandar avisos:', error.message);
    return 0;
  }
}

/** Notifica solo a quienes activaron avisos de soporte; no reutiliza la suscripción de Arena. */
export async function avisarSoporte(usuario, { titulo, texto, url = '/index.html?soporte=1', etiqueta } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(String(usuario || ''))) return 0;
  try {
    const secretos = await secretosArena();
    if (!secretos.vapid_publica || !secretos.vapid_privada) return 0;
    const suscripciones = await leerDonde(
      'soporte_push',
      `usuario=eq.${usuario}&order=creado.desc&limit=5`,
      'endpoint,p256dh,auth',
    );
    return await enviarSuscripciones(Array.isArray(suscripciones) ? suscripciones : [], secretos, { titulo, texto, url, etiqueta }, (x) =>
      borrar('soporte_push', `usuario=eq.${usuario}&endpoint=eq.${encodeURIComponent(x.endpoint)}`));
  } catch (error) {
    console.warn('⚠️ soporte push: no se pudo enviar el aviso:', error.message);
    return 0;
  }
}

async function enviarSuscripciones(suscripciones, secretos, { titulo, texto, url, etiqueta }, borrarSuscripcion) {
  let enviadas = 0;
  const cuerpo = JSON.stringify({ titulo, texto, url, etiqueta });
  await Promise.all(suscripciones.map(async (suscripcion) => {
    try {
      await webpush.sendNotification({
        endpoint: suscripcion.endpoint,
        keys: { p256dh: suscripcion.p256dh, auth: suscripcion.auth },
      }, cuerpo, {
        vapidDetails: {
          subject: ASUNTO,
          publicKey: secretos.vapid_publica,
          privateKey: secretos.vapid_privada,
        },
        TTL: 60 * 30,
        urgency: 'high',
        timeout: 5000,
      });
      enviadas++;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        await borrarSuscripcion(suscripcion).catch(() => {});
      } else {
        console.warn(`⚠️ push: no salió una notificación (${error.statusCode || error.message})`);
      }
    }
  }));
  return enviadas;
}
