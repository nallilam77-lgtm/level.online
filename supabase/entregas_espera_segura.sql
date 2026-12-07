-- Pedidos limitados: apartar para revisión las respuestas inciertas de Central One.
-- Correr una vez después de supabase/secciones.sql. No cambia pedidos existentes.

alter table public.pedidos_espera drop constraint if exists pedidos_espera_estado_check;
alter table public.pedidos_espera add constraint pedidos_espera_estado_check
  check (estado in ('esperando', 'entregando', 'revisar', 'entregado', 'vencido', 'reembolsado', 'cambiado'));

create or replace function public.espera_tomar(p_id text)
returns setof pedidos_espera
language sql
security definer
set search_path = public
as $$
  update pedidos_espera
     set estado = 'entregando', actualizado = now()
   where id_pedido = p_id
     and (estado in ('esperando', 'revisar')
          or (estado = 'entregando' and actualizado < now() - interval '10 minutes'))
  returning *
$$;

create or replace function public.espera_fin(p_id text, p_estado text, p_nota text, p_intento smallint)
returns boolean
language sql
security definer
set search_path = public
as $$
  with u as (
    update pedidos_espera
       set estado = p_estado,
           nota = left(p_nota, 500),
           intento = greatest(intento, coalesce(p_intento, 0)),
           actualizado = now()
     where id_pedido = p_id
       and p_estado in ('esperando', 'revisar', 'entregado', 'reembolsado', 'vencido', 'cambiado')
    returning 1
  )
  select exists (select 1 from u)
$$;
revoke execute on function public.espera_fin(text, text, text, smallint) from public, anon, authenticated;
grant execute on function public.espera_fin(text, text, text, smallint) to service_role;
revoke execute on function public.espera_tomar(text) from public, anon, authenticated;
grant execute on function public.espera_tomar(text) to service_role;

create or replace function public.admin_espera_reembolsar(p_id text, p_nota text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  update pedidos_espera
     set estado = 'reembolsado',
         nota = coalesce(nota || ' · ', '') || coalesce(nullif(left(trim(p_nota), 200), ''), 'Dinero devuelto'),
         actualizado = now()
   where id_pedido = p_id and estado in ('esperando', 'revisar', 'vencido');
  if not found then return false; end if;
  update recargas set estado = 'reembolsado', actualizado = now() where id_pedido = p_id;
  return true;
end;
$$;
revoke execute on function public.admin_espera_reembolsar(text, text) from public, anon;
grant execute on function public.admin_espera_reembolsar(text, text) to authenticated;

-- Mantiene los pedidos en revisión visibles en Precios hasta que el administrador los resuelva.
create or replace function public.admin_precios(p_juego text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  return jsonb_build_object(
    'tasa', codigos_tasa(),
    'ganancia', precios_ganancia(),
    'costo_partida', (select costo_partida from juego_ajustes where id = 1),
    'bs_por_ficha', (select bs_por_ficha from juego_ajustes where id = 1),
    'secciones', (
      select coalesce(jsonb_agg(jsonb_build_object('clave', s.clave, 'titulo', s.titulo, 'ganancia', s.ganancia) order by s.orden), '[]'::jsonb)
        from precios_secciones s where s.juego = p_juego
    ),
    'paquetes', (select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from precios_de(p_juego) x),
    'sin_usar', (
      select coalesce(jsonb_agg(jsonb_build_object('producto', c.producto, 'nombre', c.nombre, 'region', c.region,
               'costo_usd', c.costo_usd, 'en_stock', c.en_stock, 'stock', c.stock) order by c.costo_usd), '[]'::jsonb)
        from centralone_catalogo c
       where c.juego = p_juego and not exists (select 1 from precios p where p.producto = c.producto and p.juego = p_juego)
    ),
    'diferencias', (
      select coalesce(jsonb_agg(to_jsonb(d) order by d.paquete), '[]'::jsonb) from precios_diferencias d where d.juego = p_juego
    ),
    'cambios', (
      select coalesce(jsonb_agg(to_jsonb(x) order by x.fecha desc), '[]'::jsonb) from (
        select fecha, nombre, tipo, antes, despues from centralone_cambios
         where juego = p_juego and fecha > now() - interval '7 days' order by fecha desc limit 30
      ) x
    ),
    'esperas', (
      select coalesce(jsonb_agg(to_jsonb(e) order by e.creado desc), '[]'::jsonb) from (
        select * from pedidos_espera
         where juego = p_juego and (estado in ('esperando', 'entregando', 'revisar', 'vencido') or creado > now() - interval '3 days')
         order by creado desc limit 50
      ) e
    )
  );
end;
$$;
revoke execute on function public.admin_precios(text) from public, anon;
grant execute on function public.admin_precios(text) to authenticated, service_role;
