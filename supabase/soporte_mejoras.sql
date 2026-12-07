-- Mejoras del mini chat: imágenes privadas, indicador de operador, avisos push y datos de conversación.
-- Ejecutar una vez en Supabase → SQL Editor antes de probar imágenes o avisos push.

alter table public.soporte_mensajes
  add column if not exists imagen text;
create unique index if not exists soporte_mensajes_una_imagen_por_usuario
  on public.soporte_mensajes (usuario)
  where imagen is not null;

create table if not exists public.soporte_conversaciones (
  usuario uuid primary key references auth.users (id) on delete cascade,
  esperando_operador boolean not null default false,
  actualizado timestamptz not null default now()
);

alter table public.soporte_conversaciones enable row level security;
revoke all on public.soporte_conversaciones from anon, authenticated;

-- Suscripciones push solo para respuestas de soporte (separadas de los avisos de Arena).
create table if not exists public.soporte_push (
  endpoint text primary key check (length(endpoint) between 10 and 600),
  usuario  uuid not null references auth.users (id) on delete cascade,
  p256dh   text not null check (length(p256dh) between 20 and 200),
  auth     text not null check (length(auth) between 8 and 100),
  creado   timestamptz not null default now()
);
create index if not exists soporte_push_usuario_creado on public.soporte_push (usuario, creado desc);
alter table public.soporte_push enable row level security;
revoke all on public.soporte_push from anon, authenticated;
grant all on public.soporte_push to service_role;

-- Bucket privado: solo la API de Vercel accede con la llave secreta.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('soporte', 'soporte', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- La función del panel devuelve la ruta de la imagen; Vercel la convierte en URL firmada temporal.
drop function if exists public.soporte_admin_conversacion(uuid);
create function public.soporte_admin_conversacion(p_usuario uuid)
returns table (id bigint, autor text, texto text, creado timestamptz, leido_cliente boolean, imagen text)
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  update soporte_mensajes set leido_admin = true where usuario = p_usuario and leido_admin = false;
  return query
    select m.id, m.autor, m.texto, m.creado, m.leido_cliente, m.imagen
      from soporte_mensajes m
     where m.usuario = p_usuario
     order by m.creado asc
     limit 200;
end;
$$;
revoke execute on function public.soporte_admin_conversacion(uuid) from public, anon;
grant execute on function public.soporte_admin_conversacion(uuid) to authenticated, service_role;
