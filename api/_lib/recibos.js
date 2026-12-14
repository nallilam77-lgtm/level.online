// Recibos por correo con Resend. Nunca bloquea una compra: se llama en segundo plano cuando el pedido
// ya está completado. La tabla recibos_email guarda destino/estado y Resend deduplica por idPedido.
import { supabaseActivo, rpc, leer } from './supabase.js';

const CORREO = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export const correoValido = (valor) => CORREO.test(String(valor || '').trim());

const escapar = (valor) => String(valor ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const limpio = (valor, max = 100) => String(valor ?? '').trim().slice(0, max);

export function construirRecibo(pedido) {
  const juego = limpio(pedido.juego, 60);
  const paquete = limpio(pedido.paquete, 100);
  const idPedido = limpio(pedido.id_pedido, 80);
  const codigo = limpio(pedido.codigo, 200);
  const precio = Number(pedido.precio) > 0
    ? `${Number(pedido.precio).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs`
    : 'Consulta tu pedido';
  const referencia = limpio(pedido.referencia, 30).slice(-5);
  const consulta = `https://www.levelupstore.online/?consulta=${encodeURIComponent(idPedido)}#consulta`;
  const canje = codigo
    ? pedido.juego === 'roblox'
      ? { texto: 'Canjéalo en roblox.com/redeem. No lo compartas con nadie.', url: 'https://www.roblox.com/redeem' }
      : pedido.juego === 'tiktok'
        ? { texto: 'Canjéalo en tiktok.com/coin/redeem con una VPN conectada a Indonesia. No lo compartas con nadie.', url: 'https://www.tiktok.com/coin/redeem' }
        : { texto: 'Canjéalo en la plataforma correspondiente. No lo compartas con nadie.', url: consulta }
    : null;
  const asunto = codigo ? `Tu código de ${paquete} · Level Up` : `Recibo de ${paquete} · Level Up`;
  const lineas = [
    'Tu compra en Level Up está completada.',
    `Juego: ${juego}`,
    `Paquete: ${paquete}`,
    `Total: ${precio}`,
    `Pedido: ${idPedido}`,
    ...(referencia ? [`Referencia: •••••${referencia}`] : []),
    ...(codigo ? [`Código: ${codigo}`, canje.texto] : ['Tu recarga ya fue entregada.']),
    `Consulta el estado aquí: ${consulta}`,
    'Gracias por comprar en Level Up.',
  ];
  const bloqueCodigo = codigo
    ? `<div style="margin:20px 0;padding:16px;border:1px solid #22d3ee;border-radius:12px;background:#0b1120;text-align:center"><div style="font:700 12px Montserrat,Arial,sans-serif;color:#94a3b8;text-transform:uppercase">Tu código</div><div style="margin-top:8px;font:900 22px/1.45 Montserrat,Arial,sans-serif;color:#39ff14;word-break:break-all">${escapar(codigo)}</div><p style="margin:10px 0 0;font:400 13px/1.5 Arial,sans-serif;color:#cbd5e1">${escapar(canje.texto)}</p></div>`
    : '<p style="font:600 15px/1.6 Arial,sans-serif;color:#39ff14">Tu recarga ya fue entregada.</p>';
  const enlace = canje?.url || consulta;
  const textoBoton = canje ? 'CANJEAR / VER CÓDIGO' : 'VER MI PEDIDO';
  const html = `<!doctype html><html lang="es"><body style="margin:0;padding:24px;background:#020617;font-family:Arial,sans-serif;color:#f1f5f9"><div style="max-width:560px;margin:auto;padding:24px;border:1px solid #164e63;border-radius:18px;background:#0f172a"><h1 style="margin:0 0 12px;font:900 24px Montserrat,Arial,sans-serif;color:#22d3ee">LEVEL UP</h1><p style="font:600 15px/1.6 Arial,sans-serif">Tu compra está <strong style="color:#39ff14">completada</strong>.</p><table style="width:100%;border-collapse:collapse;font:400 14px/1.6 Arial,sans-serif"><tr><td style="padding:7px 0;color:#94a3b8">Juego</td><td style="padding:7px 0;text-align:right;font-weight:700">${escapar(juego)}</td></tr><tr><td style="padding:7px 0;color:#94a3b8">Paquete</td><td style="padding:7px 0;text-align:right;font-weight:700">${escapar(paquete)}</td></tr><tr><td style="padding:7px 0;color:#94a3b8">Total</td><td style="padding:7px 0;text-align:right;font-weight:700">${escapar(precio)}</td></tr><tr><td style="padding:7px 0;color:#94a3b8">Pedido</td><td style="padding:7px 0;text-align:right;font-weight:700">${escapar(idPedido)}</td></tr>${referencia ? `<tr><td style="padding:7px 0;color:#94a3b8">Referencia</td><td style="padding:7px 0;text-align:right;font-weight:700">•••••${escapar(referencia)}</td></tr>` : ''}</table>${bloqueCodigo}<p style="text-align:center"><a href="${escapar(enlace)}" style="display:inline-block;padding:13px 20px;border-radius:10px;background:#22d3ee;color:#0f172a;font:900 13px Montserrat,Arial,sans-serif;text-decoration:none">${textoBoton}</a></p><p style="margin:18px 0 0;font:400 12px/1.6 Arial,sans-serif;color:#94a3b8">Guarda este correo. Si necesitas ayuda, escribe a <a style="color:#22d3ee" href="https://wa.me/584228887089">soporte de Level Up</a>.</p></div></body></html>`;
  return { asunto, texto: lineas.join('\n'), html };
}

export async function enviarResend({ apiKey, from, to, asunto, texto, html, idPedido }) {
  const respuesta = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': `recibo-${idPedido}`.slice(0, 256) },
    body: JSON.stringify({ from, to, subject: asunto, text: texto, html }),
    signal: AbortSignal.timeout(8000),
  });
  const datos = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) {
    // Otro proceso ya está enviando el mismo recibo: la idempotencia evita un duplicado.
    if (respuesta.status === 409 && datos?.name === 'concurrent_idempotent_requests') return { id: datos.id || 'en_curso' };
    throw new Error(`Resend HTTP ${respuesta.status}: ${String(datos?.message || datos?.name || 'sin detalle').slice(0, 180)}`);
  }
  return { id: String(datos?.id || '') };
}

export async function registrarDestinoRecibo(idPedido, email) {
  if (!supabaseActivo() || !correoValido(email)) return;
  await rpc('recibo_registrar', { p_id_pedido: String(idPedido), p_destino: String(email).trim().toLowerCase() });
}

export async function enviarRecibo(idPedido, pedido = null) {
  const apiKey = String(process.env.RESEND_API_KEY || '').trim();
  const from = String(process.env.RESEND_FROM_EMAIL || '').trim();
  if (!supabaseActivo() || !apiKey || !from) return;
  try {
    const datos = pedido || (await leer('recargas', { id_pedido: idPedido }, 'id_pedido,juego,paquete,precio,referencia,codigo,creado'))?.[0];
    if (!datos) return;
    const [reserva] = await rpc('recibo_reservar_envio', { p_id_pedido: String(idPedido) });
    if (!reserva?.destino) return;
    try {
      const recibo = construirRecibo(datos);
      const resultado = await enviarResend({ apiKey, from, to: reserva.destino, ...recibo, idPedido });
      await rpc('recibo_marcar', { p_id_pedido: String(idPedido), p_estado: 'enviado', p_detalle: resultado.id });
    } catch (error) {
      await rpc('recibo_marcar', { p_id_pedido: String(idPedido), p_estado: 'error', p_detalle: error.message.slice(0, 300) })
        .catch(() => {});
      console.error(`⚠️ recibo: no se pudo enviar el correo del pedido ${idPedido}: ${error.message}`);
    }
  } catch (error) {
    console.error(`⚠️ recibo: no se pudo preparar el pedido ${idPedido}: ${error.message}`);
  }
}
