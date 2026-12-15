-- LEVEL UP · Asistente transaccional del mini chat de soporte (2026-12-08).
-- Aditivo e idempotente. Ejecutar después de soporte.sql y soporte_mejoras.sql.
-- No borra ni modifica filas existentes: solo añade columnas y una tabla nueva.

begin;

-- Estado de la conversación: silencio definitivo al derivar + memoria corta para ahorrar tokens.
alter table public.soporte_conversaciones
  add column if not exists escalado boolean not null default false,
  add column if not exists escalado_en timestamptz,
  add column if not exists resumen text,
  add column if not exists saludo_hecho boolean not null default false;

-- Intentos de recarga asistida desde el chat. El dinero NUNCA lo decide la IA:
-- esta fila guarda el idPedido del intento para que claim, recarga y reintento usen el MISMO id.
create table if not exists public.soporte_compras (
  id          bigint generated always as identity primary key,
  usuario     uuid not null references auth.users (id) on delete cascade,
  ultimos5    text not null check (ultimos5 ~ '^\d{5,6}$'),
  juego       text not null,
  paquete     text not null,
  id_jugador  text,
  id_pedido   text not null unique,
  estado      text not null default 'en_curso'
              check (estado in ('en_curso', 'completada', 'en_proceso', 'revision', 'fallida')),
  resultado   jsonb,
  creado      timestamptz not null default now(),
  actualizado timestamptz not null default now()
);
-- La tabla puede existir de una versión anterior con el check de SOLO 5 dígitos:
-- "create table if not exists" NO actualiza el check, así que se reemplaza a mano (2026-12-15).
alter table public.soporte_compras drop constraint if exists soporte_compras_ultimos5_check;
alter table public.soporte_compras add constraint soporte_compras_ultimos5_check check (ultimos5 ~ '^\d{5,6}$');
-- Una sola recarga asistida en curso por cuenta: dos confirmaciones simultáneas no pueden correr a la vez.
create unique index if not exists soporte_compras_un_en_curso
  on public.soporte_compras (usuario) where estado = 'en_curso';
create index if not exists soporte_compras_usuario_creado
  on public.soporte_compras (usuario, creado desc);

alter table public.soporte_compras enable row level security;
revoke all on public.soporte_compras from anon, authenticated;
grant all on public.soporte_compras to service_role;

notify pgrst, 'reload schema';

commit;
