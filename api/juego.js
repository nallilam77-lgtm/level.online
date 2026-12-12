import { cargarJuego } from './_lib/juegos/index.js';
import { registrarErrorRuntime } from './_lib/errores-runtime.js';

// Consultas por tienda: /api/juego?juego=<clave de api/_lib/juegos/index.js>&accion=<acción>
//   - precios   (GET):  catálogo del juego, con caché.
//   - verificar (POST): { id } -> valida el ID del jugador (Free Fire y Blood Strike).
//   - traer_productos (POST, solo administrador): copia el catálogo de Central One del juego a Supabase.
// El juego y la acción van siempre en la URL; el cuerpo solo lleva datos. Cada módulo de
// api/_lib/juegos/ declara sus acciones, valida sus datos y responde como los endpoints anteriores.
const ACCIONES_ARENA = {
  arena_config: 'config', arena_inscribir: 'inscribir', arena_push: 'guardarPush', arena_sala: 'sala', arena_evento: 'evento', arena_tic: 'tic',
};
export default async function handler(req, res) {
  try {
    // Panel admin → Resumen: saldo de Central One (solo administrador; _lib/precios.js). No es de un juego.
    // MacroDroid: cada pago que llega al teléfono (etapa 1 de los pagos en Supabase; _lib/pagos.js)
    if (req.query.accion === 'pago_movil') return (await import('./_lib/pago-movil.js')).pagoMovil(req, res);
    if (req.query.accion === 'pago_recibido') return (await import('./_lib/pagos.js')).pagoRecibido(req, res);
    // Panel admin → Pagos: agregar un pago a mano y limpiar (solo administrador)
    if (req.query.accion === 'pago_manual') return (await import('./_lib/pagos.js')).pagoManual(req, res);
    if (req.query.accion === 'pagos_limpiar') return (await import('./_lib/pagos.js')).limpiarPagos(req, res);
    if (req.query.accion === 'pago_estado') return (await import('./_lib/pagos.js')).pagoEstado(req, res);
    // Pagos verificados a mano (_lib/pagos-manual.js): la tienda pregunta cómo va (público, por id). Aprobar o
    // rechazar va por /api/recargar?accion=solicitud_resolver (al aprobar se hace la recarga: necesita sus 180 s)
    if (req.query.accion === 'solicitud_estado') return (await import('./_lib/pagos-manual.js')).solicitudEstado(req, res);
    if (req.query.accion === 'saldo_centralone') return (await import('./_lib/precios.js')).saldoCentralOne(req, res);
    // Códigos de regalo (canjear.html; _lib/canjes.js): canjear (público, con límite de intentos) y la lista de canjes
    if (req.query.accion === 'canjear') return (await import('./_lib/canjes.js')).canjear(req, res);
    if (req.query.accion === 'canjes') return (await import('./_lib/canjes.js')).canjesPublicos(req, res);
    if (req.query.accion === 'reto_canje') return (await import('./_lib/canjes.js')).retoCanje(req, res);
    // Panel admin → Revisión: verificar en Central One y rehacer una recarga (solo administrador; _lib/revision.js)
    if (req.query.accion === 'revision_verificar') return (await import('./_lib/revision.js')).verificarRevision(req, res);
    if (req.query.accion === 'revision_rehacer') return (await import('./_lib/revision.js')).rehacerRevision(req, res);
    // Panel admin → Códigos: recuperar el código de un pedido que quedó sin él (solo administrador; _lib/codigo-buscar.js)
    if (req.query.accion === 'codigo_buscar') return (await import('./_lib/codigo-buscar.js')).buscarCodigo(req, res);
    // Arena de Duelo de Acero (_lib/arena.js; aquí y no en un archivo propio: el plan de Vercel admite 12 funciones)
    if (Object.hasOwn(ACCIONES_ARENA, req.query.accion)) return (await import('./_lib/arena.js'))[ACCIONES_ARENA[req.query.accion]](req, res);
    // Panel → Precios: un pedido que espera stock se cambia por otro paquete (solo administrador; _lib/esperas.js)
    if (req.query.accion === 'espera_cambiar') return (await import('./_lib/esperas.js')).cambiarEspera(req, res);
    // Sorteo de videos (2×560 diamantes): participar público; lista y ganador solo administrador (_lib/sorteo.js)
    if (req.query.accion === 'sorteo_participar') return (await import('./_lib/sorteo.js')).participar(req, res);
    if (req.query.accion === 'sorteo_admin_lista') return (await import('./_lib/sorteo.js')).adminLista(req, res);
    if (req.query.accion === 'sorteo_admin_ganador') return (await import('./_lib/sorteo.js')).adminGanador(req, res);
    // Eventos (sorteos/promos): anuncio público + CRUD del administrador (_lib/eventos.js)
    if (req.query.accion === 'eventos_activos') return (await import('./_lib/eventos.js')).activos(req, res);
    if (req.query.accion === 'eventos_admin_lista') return (await import('./_lib/eventos.js')).adminLista(req, res);
    if (req.query.accion === 'eventos_admin_guardar') return (await import('./_lib/eventos.js')).adminGuardar(req, res);
    // Binance: config pública (Pay ID + tasa) para el botón y los precios en USDT
    if (req.query.accion === 'binance_config') return (await import('./_lib/binance.js')).configPublica(req, res);
    const juego = await cargarJuego(req.query.juego);
    if (!juego) {
      return res.status(400).json({ status: "error", message: "Juego no válido." });
    }

    const { accion } = req.query;
    // Panel admin → Precios: "🔄 Traer productos de Central One" (solo administrador; _lib/precios.js)
    if (accion === 'traer_productos') return (await import('./_lib/precios.js')).traerProductos(req, res, req.query.juego);
    if (typeof accion !== 'string' || !Object.hasOwn(juego.acciones, accion)) {
      return res.status(400).json({ status: "error", message: "Acción no disponible para este juego." });
    }

    return await juego.acciones[accion](req, res);
  } catch (error) {
    // Fallo al cargar el módulo del juego u otro error no controlado por la acción
    console.error(`Error en api/juego (${req.query.juego}/${req.query.accion}):`, error.message);
    registrarErrorRuntime({ endpoint: 'api/juego', fase: 'router', categoria: 'interna', codigoHttp: 500, mensaje: error.message });
    return res.status(500).json({ status: "error", message: "Falla interna del servidor." });
  }
}
