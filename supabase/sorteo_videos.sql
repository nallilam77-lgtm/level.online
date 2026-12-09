-- LEVEL UP · Sorteo de videos (2 ganadores × 560 diamantes) (2026-12-09). Aditivo e idempotente.
-- Los participantes pegan el enlace público de su video; el administrador los revisa y marca ganadores.

begin;

create table if not exists public.sorteo_videos (
  id         bigint generated always as identity primary key,
  enlace     text not null unique check (enlace ~ '^https?://'),
  red        text not null default 'otro',
  contacto   text,
  creado     timestamptz not null default now(),
  ganador    boolean not null default false
);
create index if not exists sorteo_videos_creado on public.sorteo_videos (creado desc);

alter table public.sorteo_videos enable row level security;
revoke all on public.sorteo_videos from anon, authenticated;
grant all on public.sorteo_videos to service_role;

-- Participar (público, sin sesión): valida URL, detecta la red y evita el enlace duplicado.
create or replace function public.sorteo_participar(p_enlace text, p_contacto text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_url text;
  v_red text;
begin
  v_url := trim(coalesce(p_enlace, ''));
  if v_url !~ '^https?://[^ ]+\.[^ ]+' then
    return jsonb_build_object('status','error','message','Pega un enlace válido que empiece por http:// o https://');
  end if;
  if length(v_url) > 500 then
    return jsonb_build_object('status','error','message','El enlace es demasiado largo.');
  end if;
  v_red := case
    when v_url ~* 'tiktok\.com' then 'tiktok'
    when v_url ~* 'instagram\.com' then 'instagram'
    when v_url ~* '(youtube\.com|youtu\.be)' then 'youtube'
    when v_url ~* '(facebook\.com|fb\.watch)' then 'facebook'
    when v_url ~* '(twitter\.com|x\.com)' then 'x'
    else 'otro' end;
  begin
    insert into sorteo_videos (enlace, red, contacto)
    values (v_url, v_red, nullif(trim(coalesce(p_contacto,'')), ''));
  exception when unique_violation then
    return jsonb_build_object('status','error','message','Ese video ya está participando. ¡Suerte!');
  end;
  return jsonb_build_object('status','success','red',v_red);
end;
$$;
revoke execute on function public.sorteo_participar(text,text) from public;
grant execute on function public.sorteo_participar(text,text) to anon, authenticated, service_role;

-- Panel: lista de participaciones (solo administrador).
create or replace function public.sorteo_admin_lista()
returns table (id bigint, enlace text, red text, contacto text, creado timestamptz, ganador boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_revisar();
  return query select s.id, s.enlace, s.red, s.contacto, s.creado, s.ganador
    from sorteo_videos s order by s.creado desc limit 500;
end;
$$;
revoke execute on function public.sorteo_admin_lista() from public, anon;
grant execute on function public.sorteo_admin_lista() to authenticated, service_role;

-- Panel: marcar / desmarcar ganador (solo administrador).
create or replace function public.sorteo_admin_ganador(p_id bigint, p_ganador boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform admin_revisar();
  update sorteo_videos set ganador = coalesce(p_ganador, false) where id = p_id;
end;
$$;
revoke execute on function public.sorteo_admin_ganador(bigint,boolean) from public, anon;
grant execute on function public.sorteo_admin_ganador(bigint,boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
