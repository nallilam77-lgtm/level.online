-- =====================================================================
-- LEVEL UP · MINI CHAT DE SOPORTE (desde 2026-12-06)
--
-- Cómo instalarlo: Supabase → SQL Editor → New query → pega TODO este archivo → Run.
-- Se puede volver a correr. Necesita supabase/codigos.sql (la función admin_revisar).
--
--   soporte_mensajes  el mini chat que abre el botón de WhatsApp en la página:
--                     SOLO con sesión (api/ia-soporte.js comprueba el token). El servidor guarda
--                     lo que escribe el cliente y la respuesta de la IA; el administrador contesta
--                     desde admin.html → Clientes → Soporte. El navegador nunca escribe aquí:
--                     sin políticas para authenticated, todo pasa por Vercel con la llave secreta.
--   soporte_admin_lista / soporte_admin_conversacion  lo que lee el panel (solo administradores).
-- =====================================================================

create table if not exists public.soporte_mensajes (
  id            bigint generated always as identity primary key,
  usuario       uuid not null references auth.users (id) on delete cascade,
  autor         text not null check (autor in ('cliente', 'ia', 'admin')),
  juego         text,
  texto         text not null check (length(texto) between 1 and 1500),
  creado        timestamptz not null default now(),
  leido_admin   boolean not null default false,
  leido_cliente boolean not null default false
);
create index if not exists soporte_mensajes_usuario_creado on public.soporte_mensajes (usuario, creado desc);
create index if not exists soporte_mensajes_admin_pendientes on public.soporte_mensajes (leido_admin) where leido_admin = false;

alter table public.soporte_mensajes enable row level security;
revoke all on public.soporte_mensajes from anon, authenticated;

-- Lista del panel: una fila por cliente, con su último mensaje y cuánto falta por leer.
-- No devuelve correos: solo el nombre de Google y la foto (igual que el ranking público).
create or replace function public.soporte_admin_lista()
returns table (usuario uuid, nombre text, foto text, ultimo text, ultimo_creado timestamptz, no_leidos bigint, total bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  return query
    with ultimo as (
      select distinct on (m.usuario) m.usuario, m.texto, m.creado
        from soporte_mensajes m
       order by m.usuario, m.creado desc
    ), resumen as (
      select m.usuario,
             count(*) filter (where m.leido_admin = false) as no_leidos,
             count(*) as total
        from soporte_mensajes m
       group by m.usuario
    )
    select u.usuario,
           coalesce(nullif(trim(a.raw_user_meta_data ->> 'full_name'), ''), 'Cliente'),
           nullif(a.raw_user_meta_data ->> 'avatar_url', ''),
           u.texto,
           u.creado,
           r.no_leidos,
           r.total
      from ultimo u
      join resumen r on r.usuario = u.usuario
      left join auth.users a on a.id = u.usuario
     order by u.creado desc
     limit 50;
end;
$$;
revoke execute on function public.soporte_admin_lista() from public, anon;
grant execute on function public.soporte_admin_lista() to authenticated, service_role;

-- Una conversación. Al abrirla se marcan leídos para el administrador.
create or replace function public.soporte_admin_conversacion(p_usuario uuid)
returns table (id bigint, autor text, texto text, creado timestamptz, leido_cliente boolean)
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  update soporte_mensajes set leido_admin = true where usuario = p_usuario and leido_admin = false;
  return query
    select m.id, m.autor, m.texto, m.creado, m.leido_cliente
      from soporte_mensajes m
     where m.usuario = p_usuario
     order by m.creado asc
     limit 200;
end;
$$;
revoke execute on function public.soporte_admin_conversacion(uuid) from public, anon;
grant execute on function public.soporte_admin_conversacion(uuid) to authenticated, service_role;
