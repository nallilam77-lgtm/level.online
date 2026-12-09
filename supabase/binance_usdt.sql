-- LEVEL UP · Binance Pay (USDT) por monto único (2026-12-09). Aditivo e idempotente.
-- Ejecutar después de pagos.sql. La macro manda solo el monto; la tienda reserva un monto único
-- con céntimos y hace match EXACTO. Ver docs/learnings/MACRO_BINANCE_USDT.md.

begin;

-- Origen y moneda del pago (los de Pago Móvil siguen siendo VES por defecto).
alter table public.pagos drop constraint if exists pagos_origen_check;
alter table public.pagos add constraint pagos_origen_check
  check (origen in ('pago_movil','bdv','transferencia','manual','binance_usdt','otro'));
alter table public.pagos add column if not exists moneda text not null default 'VES'
  check (moneda in ('VES','USDT'));

-- Intentos de pago Binance: el monto_usdt reservado es ÚNICO entre los pendientes (la reserva es
-- atómica en la base: dos pedidos no pueden recibir el mismo monto). Vence a los 15 min.
create table if not exists public.binance_intentos (
  id_pedido     text primary key,
  usuario       uuid not null references auth.users (id) on delete cascade,
  juego         text not null,
  paquete       text not null,
  id_jugador    text not null,
  zona          text,
  precio_bs     numeric(14,2) not null,
  monto_usdt    numeric(14,2) not null,
  estado        text not null default 'pendiente'
                check (estado in ('pendiente','en_proceso','completada','revision','vencida','fallida')),
  pago_referencia text,
  resultado     jsonb,
  creado        timestamptz not null default now(),
  vence         timestamptz not null default now() + interval '15 minutes',
  actualizado   timestamptz not null default now()
);
create unique index if not exists binance_intentos_monto_unico
  on public.binance_intentos (monto_usdt) where estado = 'pendiente';
create index if not exists binance_intentos_usuario on public.binance_intentos (usuario, creado desc);
alter table public.binance_intentos enable row level security;
revoke all on public.binance_intentos from anon, authenticated;
grant all on public.binance_intentos to service_role;

-- Reserva un monto único >= precio (redondeado al céntimo hacia ARRIBA, nunca menos).
-- Prueba céntimos consecutivos; el índice único garantiza que dos reservas no empaten.
-- Para montos pequeños (< 5 USDT) el rango es de solo 10 céntimos (recargo máx 0.09).
create or replace function public.binance_reservar(
  p_usuario uuid, p_juego text, p_paquete text, p_id_jugador text, p_zona text, p_base numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_entero bigint;
  v_cent int;
  v_rango int;
  v_monto numeric;
  v_id text;
begin
  if p_usuario is null or p_base is null or p_base <= 0 then
    return jsonb_build_object('status','error','message','Datos inválidos.');
  end if;
  v_entero := floor(p_base);
  v_cent := ceil((p_base - v_entero) * 100);
  if v_cent >= 100 then v_entero := v_entero + 1; v_cent := 0; end if;
  v_rango := case when p_base < 5 then 10 else 100 end;
  v_id := gen_random_uuid()::text;
  for k in 0 .. (v_rango - 1) loop
    v_monto := v_entero + ((v_cent + k) % 100) / 100.0
             + case when (v_cent + k) >= 100 then 1 else 0 end;
    v_monto := round(v_monto, 2);
    begin
      insert into binance_intentos (id_pedido, usuario, juego, paquete, id_jugador, zona, precio_bs, monto_usdt)
      values (v_id, p_usuario, p_juego, p_paquete, p_id_jugador, nullif(p_zona,''), round(p_base,2), v_monto);
      return jsonb_build_object('status','success','id_pedido',v_id,'monto_usdt',v_monto,
        'vence', (now() + interval '15 minutes'));
    exception when unique_violation then
      continue;   -- ese céntimo ya está reservado: prueba el siguiente
    end;
  end loop;
  return jsonb_build_object('status','error','message','No hay un monto libre ahora: intenta en un minuto o paga con Pago Móvil.');
end;
$$;
revoke execute on function public.binance_reservar(uuid,text,text,text,text,numeric) from public, anon, authenticated;
grant execute on function public.binance_reservar(uuid,text,text,text,text,numeric) to service_role;

notify pgrst, 'reload schema';
commit;
