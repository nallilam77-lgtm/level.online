-- LEVEL UP · Ganancia en USDT para Binance (por defecto 4%). Aditivo e idempotente.
begin;
insert into configuracion (clave, valor, publico, actualizado)
select 'ganancia_usdt', '4'::jsonb, false, now()
where not exists (select 1 from configuracion where clave = 'ganancia_usdt');
notify pgrst, 'reload schema';
commit;
