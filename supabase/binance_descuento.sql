-- LEVEL UP · Código de descuento en pedidos Binance USDT (2026-12-09). Aditivo e idempotente.
begin;
alter table public.binance_intentos add column if not exists codigo_descuento text;
notify pgrst, 'reload schema';
commit;
