-- Guarda la última secuencia recibida por pedido de Central One.
-- Correr antes de desplegar el cambio en api/centralone-webhook.js.
-- Permite que un reintento con la misma secuencia se procese otra vez (si Vercel falló),
-- pero ignora un evento más viejo para el mismo reference_code.

create table if not exists public.centralone_eventos (
  referencia text primary key check (referencia ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  secuencia bigint not null default 0 check (secuencia >= 0),
  actualizado timestamptz not null default now()
);
create index if not exists centralone_eventos_actualizado on public.centralone_eventos (actualizado);
alter table public.centralone_eventos enable row level security;
revoke all on public.centralone_eventos from anon, authenticated;
grant all on public.centralone_eventos to service_role;

create or replace function public.centralone_evento_reciente(p_referencia text, p_secuencia bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actual bigint;
begin
  if coalesce(p_referencia, '') !~ '^[A-Za-z0-9_.:-]{1,80}$' or coalesce(p_secuencia, -1) < 0 then
    raise exception 'aviso de Central One inválido' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('centralone:' || p_referencia));
  select secuencia into v_actual from centralone_eventos where referencia = p_referencia for update;
  if not found then
    insert into centralone_eventos (referencia, secuencia) values (p_referencia, p_secuencia);
    return true;
  end if;

  -- Secuencia 0 es el formato antiguo: se acepta hasta que llegue un aviso secuenciado.
  if p_secuencia = 0 then return v_actual = 0; end if;
  if p_secuencia < v_actual then return false; end if;
  if p_secuencia > v_actual then
    update centralone_eventos set secuencia = p_secuencia, actualizado = now()
     where referencia = p_referencia;
  else
    update centralone_eventos set actualizado = now() where referencia = p_referencia;
  end if;
  if random() < 0.02 then
    delete from centralone_eventos where actualizado < now() - interval '30 days';
  end if;
  return true;
end;
$$;
revoke execute on function public.centralone_evento_reciente(text, bigint) from public, anon, authenticated;
grant execute on function public.centralone_evento_reciente(text, bigint) to service_role;
