import { cargarJuego } from './_lib/juegos/index.js';
import { conHistorial, prepararCompletarDesdePerfil } from './_lib/historial.js';
import { idBloqueado, recargaBloqueada } from './_lib/bloqueados.js';
import { registrarErrorRuntime } from './_lib/errores-runtime.js';
import { correoValido } from './_lib/recibos.js';

// Recargas: POST /api/recargar?juego=<clave de api/_lib/juegos/index.js> (maxDuration 180 en vercel.json).
// Cada módulo de api/_lib/juegos/ valida sus datos y mantiene sus propios tiempos y reglas de
// reintento (Roblox nunca reintenta la compra), así que el enrutador solo decide a quién llamar.
// Con sesión iniciada (cabecera Authorization), conHistorial guarda la recarga en el perfil del cliente
// después de responder (_lib/historial.js); sin sesión no hace nada.
export default async function handler(req, res) {
  try {
    // Panel admin → Pagos por aprobar: aprobar un pago a mano HACE la recarga del cliente aquí (180 s); solo administrador
    if (req.query.accion === 'solicitud_resolver') return (await import('./_lib/pagos-manual.js')).solicitudResolver(req, res);
    // El pago de alguien que esperaba en "Revisar pagos" llegó por la macro: se suelta solo (llamada interna)
    if (req.query.accion === 'solicitud_auto') return (await import('./_lib/pagos-manual.js')).solicitudAuto(req, res);
    // Recarga rápida (ventas por WhatsApp): el administrador usa un pago libre desde el panel (necesita los 180 s)
    if (req.query.accion === 'recarga_rapida') return (await import('./_lib/recarga-rapida.js')).recargaRapida(req, res);
    // Recarga asistida desde el mini chat de soporte: la confirma el cliente, la ejecuta el servidor (180 s)
    if (req.query.accion === 'chat_comprar') return (await import('./_lib/chat-compras.js')).chatComprar(req, res);
    // Binance Pay (USDT) por monto único: reservar / estado / "Ya pagué" (match exacto + entrega)
    if (req.query.accion === 'binance_crear') return (await import('./_lib/binance.js')).crearIntento(req, res);
    if (req.query.accion === 'binance_estado') return (await import('./_lib/binance.js')).estadoIntento(req, res);
    if (req.query.accion === 'binance_ya_pague') return (await import('./_lib/binance.js')).yaPague(req, res);
    // COMPATIBILIDAD TEMPORAL: la página anterior de Free Fire llamaba a /api/recargar sin ?juego.
    // Quitar este valor por defecto junto con las redirecciones de vercel.json.
    const juego = await cargarJuego(req.query.juego ?? 'freefire');
    if (!juego) {
      return res.status(400).json({ status: "error", message: "Juego no válido." });
    }

    const clave = String(req.query.juego ?? 'freefire');
    // ID bloqueado por estafa (_lib/bloqueados.js): el pago se marca "Usado" y NO se entrega la recarga.
    // Solo el flujo público de compra nueva (las herramientas del administrador siguen su camino normal).
    if (req.method === 'POST' && !req.query.accion && req.body?.tokenComplemento === undefined && req.body?.completarPedido === undefined && await idBloqueado(req.body)) {
      return await recargaBloqueada(req, res, clave);
    }
    // Completar un pago insuficiente desde el perfil (cuenta de Level Up): se comprueba el dueño del pedido
    if (req.method === 'POST' && req.body && typeof req.body === 'object' && req.body.completarPedido !== undefined) {
      const rechazo = await prepararCompletarDesdePerfil(req, clave);
      if (rechazo) return res.status(rechazo.codigo).json(rechazo.cuerpo);
    }
    // Una compra nueva pública necesita un correo para el recibo. Complementos y herramientas
    // administrativas conservan el correo ya registrado en el pedido original.
    if (req.method === 'POST' && !req.query.accion && !req.body?.tokenComplemento && req.body?.completarPedido === undefined && !correoValido(req.body?.email)) {
      return res.status(400).json({ status: 'error', message: 'Escribe un correo válido para recibir tu recibo de compra.' });
    }
    return await conHistorial(req, res, clave, () => juego.recargar(req, res));
  } catch (error) {
    // Fallo al cargar el módulo del juego (cada recarga maneja sus propios errores)
    console.error(`Error en api/recargar (${req.query.juego}):`, error.message);
    registrarErrorRuntime({ endpoint: 'api/recargar', fase: 'router', categoria: 'interna', codigoHttp: 500, mensaje: error.message });
    return res.status(500).json({ status: "error", message: "Falla interna del servidor." });
  }
}
