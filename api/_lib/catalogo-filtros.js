// Paquetes retirados de la venta pública. Solo afecta compras nuevas: el historial y los pagos
// por completar anteriores conservan su camino de entrega.
export function paqueteRetirado(juego, paqueteOSeccion) {
  return juego === 'giftcards' && /itunes|app\s*store/i.test(String(paqueteOSeccion || ''));
}
