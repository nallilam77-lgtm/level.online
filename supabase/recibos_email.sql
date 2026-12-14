-- Recibos por correo con Resend (2026-12-14). Ejecutar UNA vez en Supabase.
-- Solo guarda el destino y el estado del envío. NO cambia ni borra pedidos existentes.
create table if not exists public.recibos_email (
  id_pedido   text primary key,
  destino     text not null,
  estado      text not null default 'pendiente' check (estado in ('pendiente', 'procesando', 'enviado', 'error')),
  detalle     text,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

alter table public.recibos_email enable row level security;
revoke all on public.recibos_email from anon, authenticated;
grant all on public.recibos_email to service_role;

-- Registrar el correo al crear el pedido, aunque quede en proceso. Nunca sobrescribe un pedido de recibo.
create or replace function public.recibo_registrar(p_id_pedido text, p_destino text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_id_pedido !~ '^[A-Za-z0-9-]{8,80}$' then return; end if;
  if p_destino !~* '^[^[:space:]@]{1,64}@[^[:space:]]+\.[^[:space:]]{2,}$' then return; end if;
  insert into public.recibos_email (id_pedido, destino)
  values (p_id_pedido, lower(trim(p_destino)))
  on conflict (id_pedido) do nothing;
end;
$$;

-- Reserva atómica del envío. Solo una instancia puede marcarlo "procesando" a la vez.
create or replace function public.recibo_reservar_envio(p_id_pedido text)
returns table (destino text)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
    update public.recibos_email
       set estado = 'procesando', actualizado = now()
     where id_pedido = p_id_pedido
       and (estado in ('pendiente', 'error')
            or (estado = 'procesando' and actualizado < now() - interval '10 minutes'))
     returning destino;
end;
$$;

create or replace function public.recibo_marcar(p_id_pedido text, p_estado text, p_detalle text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_estado not in ('enviado', 'error') then raise exception 'estado de recibo inválido' using errcode = '22023'; end if;
  update public.recibos_email
     set estado = p_estado, detalle = left(coalesce(p_detalle, ''), 300), actualizado = now()
   where id_pedido = p_id_pedido;
end;
$$;

-- Un pago complementario puede cambiar el id del pedido: el recibo lo sigue para el webhook.
create or replace function public.recibo_renombrar(p_original text, p_nuevo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_original !~ '^[A-Za-z0-9-]{8,80}$' or p_nuevo !~ '^[A-Za-z0-9-]{8,80}$' then return; end if;
  update public.recibos_email
     set id_pedido = p_nuevo, actualizado = now()
   where id_pedido = p_original
     and not exists (select 1 from public.recibos_email where id_pedido = p_nuevo);
end;
$$;

revoke execute on function public.recibo_registrar(text, text) from public, anon, authenticated;
revoke execute on function public.recibo_reservar_envio(text) from public, anon, authenticated;
revoke execute on function public.recibo_marcar(text, text, text) from public, anon, authenticated;
revoke execute on function public.recibo_renombrar(text, text) from public, anon, authenticated;
grant execute on function public.recibo_registrar(text, text) to service_role;
grant execute on function public.recibo_reservar_envio(text) to service_role;
grant execute on function public.recibo_marcar(text, text, text) to service_role;
grant execute on function public.recibo_renombrar(text, text) to service_role;
