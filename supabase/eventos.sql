-- LEVEL UP · Eventos (sorteos y promociones) con imagen (2026-12-09). Aditivo e idempotente.
-- El admin crea eventos y sube su imagen al bucket público "eventos"; el inicio muestra el
-- anuncio y /eventos.html muestra el detalle + formulario de participación.

begin;

create table if not exists public.eventos (
  id          bigint generated always as identity primary key,
  titulo      text not null,
  descripcion text not null default '',
  premio      text not null default '',
  imagen      text,
  tipo        text not null default 'sorteo' check (tipo in ('sorteo','promo')),
  activo      boolean not null default true,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
alter table public.eventos enable row level security;
revoke all on public.eventos from anon, authenticated;
grant all on public.eventos to service_role;

-- Bucket público de imágenes de eventos (solo el administrador escribe).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('eventos', 'eventos', true, 2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "eventos lectura publica" on storage.objects;
create policy "eventos lectura publica" on storage.objects for select using (bucket_id = 'eventos');
drop policy if exists "eventos admin escribe" on storage.objects;
create policy "eventos admin escribe" on storage.objects for insert to authenticated
  with check (bucket_id = 'eventos' and public.es_admin());
drop policy if exists "eventos admin actualiza" on storage.objects;
create policy "eventos admin actualiza" on storage.objects for update to authenticated
  using (bucket_id = 'eventos' and public.es_admin());
drop policy if exists "eventos admin borra" on storage.objects;
create policy "eventos admin borra" on storage.objects for delete to authenticated
  using (bucket_id = 'eventos' and public.es_admin());

-- Eventos activos (público: el inicio y /eventos.html los leen).
create or replace function public.eventos_activos()
returns table (id bigint, titulo text, descripcion text, premio text, imagen text, tipo text)
language sql stable security definer set search_path = public as $$
  select e.id, e.titulo, e.descripcion, e.premio, e.imagen, e.tipo
    from eventos e where e.activo order by e.creado desc limit 10;
$$;
revoke execute on function public.eventos_activos() from public;
grant execute on function public.eventos_activos() to anon, authenticated, service_role;

-- Panel: lista todos (solo administrador).
create or replace function public.eventos_admin_lista()
returns table (id bigint, titulo text, descripcion text, premio text, imagen text, tipo text, activo boolean, creado timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform admin_revisar();
  return query select e.id, e.titulo, e.descripcion, e.premio, e.imagen, e.tipo, e.activo, e.creado
    from eventos e order by e.creado desc limit 100;
end;
$$;
revoke execute on function public.eventos_admin_lista() from public, anon;
grant execute on function public.eventos_admin_lista() to authenticated, service_role;

-- Panel: crear o editar (solo administrador). p_id null = crear.
create or replace function public.eventos_admin_guardar(
  p_id bigint, p_titulo text, p_descripcion text, p_premio text, p_imagen text, p_tipo text, p_activo boolean
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  perform admin_revisar();
  if coalesce(trim(p_titulo),'') = '' then return jsonb_build_object('status','error','message','Pon un título.'); end if;
  if p_id is null then
    insert into eventos (titulo, descripcion, premio, imagen, tipo, activo)
    values (trim(p_titulo), coalesce(p_descripcion,''), coalesce(p_premio,''), nullif(p_imagen,''), coalesce(nullif(p_tipo,''),'sorteo'), coalesce(p_activo,true))
    returning id into v_id;
  else
    update eventos set titulo=trim(p_titulo), descripcion=coalesce(p_descripcion,''), premio=coalesce(p_premio,''),
      imagen=nullif(p_imagen,''), tipo=coalesce(nullif(p_tipo,''),'sorteo'), activo=coalesce(p_activo,true), actualizado=now()
      where id=p_id returning id into v_id;
    if v_id is null then return jsonb_build_object('status','error','message','Ese evento no existe.'); end if;
  end if;
  return jsonb_build_object('status','success','id',v_id);
end;
$$;
revoke execute on function public.eventos_admin_guardar(bigint,text,text,text,text,text,boolean) from public, anon;
grant execute on function public.eventos_admin_guardar(bigint,text,text,text,text,text,boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
