-- LEVEL UP · Interruptor público de USDT (2026-12-09). Aditivo e idempotente.
-- usdt_activo=false → los clientes no ven el botón del inicio ni el catálogo/precios USDT y el
-- servidor rechaza generar montos (503). No borra la configuración (Pay ID/tasa/ganancia se conservan).
-- Para reactivar: update configuracion set valor='true'::jsonb where clave='usdt_activo';
begin;
insert into configuracion (clave, valor, publico, actualizado)
select 'usdt_activo', 'true'::jsonb, true, now()
where not exists (select 1 from configuracion where clave = 'usdt_activo');
notify pgrst, 'reload schema';
commit;
