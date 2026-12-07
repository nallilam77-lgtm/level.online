-- Gift Cards: habilitar el juego en precios/historial y acreditar fichas.
-- Correr una vez en Supabase → SQL Editor, DESPUÉS de precios.sql, manuales.sql,
-- tienda.sql, secciones.sql, minijuego.sql y giftcards_secciones.sql.
-- Se puede volver a correr; no cambia precios ni paquetes existentes.

-- Gift Cards es otro juego válido en el catálogo y en el historial.
alter table public.precios drop constraint if exists precios_juego_check;
alter table public.precios add constraint precios_juego_check
  check (juego in ('freefire', 'bloodstrike', 'mobilelegends', 'roblox',
                   'fcmobile', 'codmobile', 'clashroyale', 'giftcards', 'arenabreakout',
                   'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                   'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'));

alter table public.recargas drop constraint if exists recargas_juego_check;
alter table public.recargas add constraint recargas_juego_check
  check (juego in ('freefire', 'bloodstrike', 'mobilelegends', 'roblox',
                   'fcmobile', 'codmobile', 'clashroyale', 'giftcards', 'arenabreakout',
                   'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                   'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'));

-- Un código de Roblox o Gift Card es una unidad por paquete. Impide que el panel
-- calcule precio × cantidad cuando la compra y entrega solo reciben un código.
drop function if exists public.admin_precio_guardar(bigint, text, text, text, integer, numeric, boolean, integer);
create or replace function public.admin_precio_guardar(
  p_id bigint, p_juego text, p_paquete text, p_producto text,
  p_cantidad integer default 1, p_precio_manual numeric default null,
  p_activo boolean default true, p_orden integer default null, p_seccion text default null
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paquete text := trim(coalesce(p_paquete, ''));
  v_producto text := nullif(lower(trim(coalesce(p_producto, ''))), '');
  v_seccion text := nullif(trim(coalesce(p_seccion, '')), '');
  v_id bigint;
begin
  perform admin_revisar();
  if p_juego not in ('freefire', 'bloodstrike', 'mobilelegends', 'roblox',
                     'fcmobile', 'codmobile', 'clashroyale', 'giftcards', 'arenabreakout',
                     'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                     'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile') then
    raise exception 'Juego no válido.' using errcode = '22023';
  end if;
  if p_juego in ('fcmobile', 'codmobile', 'clashroyale') and v_producto is not null then
    raise exception 'Las tiendas manuales no usan productos de Central One: pon el precio a mano.' using errcode = '22023';
  end if;
  if length(v_paquete) not between 1 and 80 then
    raise exception 'Escribe el nombre del paquete (máximo 80 letras).' using errcode = '22023';
  end if;
  if v_producto is not null and v_producto !~ '^[0-9a-f-]{36}$' then
    raise exception 'El producto de Central One no es válido.' using errcode = '22023';
  end if;
  if coalesce(p_cantidad, 1) not between 1 and 10 then
    raise exception 'La cantidad va de 1 a 10.' using errcode = '22023';
  end if;
  if p_juego in ('roblox', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
                 'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile')
     and coalesce(p_cantidad, 1) <> 1 then
    raise exception 'Estos juegos se venden como un producto por paquete (cantidad 1).' using errcode = '22023';
  end if;
  if p_precio_manual is not null and p_precio_manual <= 0 then
    raise exception 'El precio tiene que ser mayor que 0 (o déjalo vacío para calcularlo solo).' using errcode = '22023';
  end if;
  if v_producto is null and p_precio_manual is null then
    raise exception 'Un paquete sin producto de Central One necesita precio a mano.' using errcode = '22023';
  end if;
  if v_seccion is not null and not exists (
    select 1 from precios_secciones where juego = p_juego and clave = v_seccion
  ) then
    raise exception 'Esa sección no existe.' using errcode = '22023';
  end if;
  if exists (
    select 1 from precios
     where juego = p_juego and paquete = v_paquete and id is distinct from p_id
  ) then
    raise exception 'Ya hay un paquete llamado "%" en este juego.', v_paquete using errcode = '23505';
  end if;
  if p_id is null then
    insert into precios (juego, paquete, producto, cantidad, precio_manual, activo, orden, seccion)
    values (p_juego, v_paquete, v_producto, coalesce(p_cantidad, 1), round(p_precio_manual, 2),
            coalesce(p_activo, true),
            coalesce(p_orden, (select coalesce(max(orden), 0) + 1 from precios where juego = p_juego)),
            coalesce(v_seccion, precios_seccion_auto(p_juego, v_paquete)))
    returning id into v_id;
  else
    update precios
       set paquete = v_paquete, producto = v_producto, cantidad = coalesce(p_cantidad, 1),
           precio_manual = round(p_precio_manual, 2), activo = coalesce(p_activo, activo),
           orden = coalesce(p_orden, orden), seccion = coalesce(v_seccion, seccion), actualizado = now()
     where id = p_id and juego = p_juego
    returning id into v_id;
    if v_id is null then raise exception 'No existe ese paquete.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.admin_precio_guardar(bigint, text, text, text, integer, numeric, boolean, integer, text)
  from public, anon;
grant execute on function public.admin_precio_guardar(bigint, text, text, text, integer, numeric, boolean, integer, text)
  to authenticated, service_role;

-- Gift Cards también suma al saldo del minijuego cuando el pedido queda entregado.
create or replace function public.juego_fichas_por_recarga()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_fichas integer;
  v_manual integer;
  v_filas integer;
begin
  if new.usuario is null or new.juego not in ('freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'giftcards',
                                               'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                                               'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile') then
    return new;
  end if;
  if new.estado = 'completado' and (tg_op = 'INSERT' or old.estado is distinct from 'completado') then
    begin
      select p.fichas into v_manual
        from precios p where p.juego = new.juego and p.paquete = new.paquete;
    exception when others then
      v_manual := null;
    end;
    if v_manual is not null then
      v_fichas := v_manual;
    else
      select greatest(1, floor(coalesce(new.precio, 0) / a.bs_por_ficha))::integer
        into v_fichas from juego_ajustes a where a.id = 1;
    end if;
    if coalesce(v_fichas, 0) > 0 then
      insert into juego_movimientos (usuario, cambio, motivo, id_pedido)
      values (new.usuario, v_fichas, 'recarga', new.id_pedido)
      on conflict (id_pedido, motivo) do nothing;
      get diagnostics v_filas = row_count;
      if v_filas > 0 then
        insert into juego_fichas (usuario, fichas) values (new.usuario, v_fichas)
        on conflict (usuario) do update
          set fichas = juego_fichas.fichas + v_fichas, actualizado = now();
      end if;
    end if;
  end if;
  if new.estado = 'reembolsado' and tg_op = 'UPDATE' and old.estado is distinct from 'reembolsado' then
    select m.cambio into v_fichas
      from juego_movimientos m where m.id_pedido = new.id_pedido and m.motivo = 'recarga';
    if v_fichas is not null then
      insert into juego_movimientos (usuario, cambio, motivo, id_pedido)
      values (new.usuario, -v_fichas, 'reembolso', new.id_pedido)
      on conflict (id_pedido, motivo) do nothing;
      get diagnostics v_filas = row_count;
      if v_filas > 0 then
        update juego_fichas set fichas = fichas - v_fichas, actualizado = now()
         where usuario = new.usuario;
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.juego_fichas_por_recarga() from public, anon, authenticated;

create or replace function public.fichas_por_paquete()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(t.juego, t.paquetes), '{}'::jsonb)
    from (
      select j as juego,
             (select coalesce(jsonb_object_agg(x.paquete, x.fichas_manual), '{}'::jsonb)
                from precios_de(j) x where x.activo and x.fichas_manual is not null) as paquetes
        from unnest(array['freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'giftcards',
                          'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                          'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile']) j
    ) t;
$$;
revoke execute on function public.fichas_por_paquete() from public, anon, authenticated;
grant execute on function public.fichas_por_paquete() to service_role;

-- Acredita una sola vez las Gift Cards completadas que ya existan antes de esta migración.
with dadas as (
  insert into juego_movimientos (usuario, cambio, motivo, id_pedido)
  select r.usuario,
         coalesce(p.fichas, greatest(1, floor(coalesce(r.precio, 0) / a.bs_por_ficha))::integer),
         'recarga', r.id_pedido
    from recargas r
    cross join juego_ajustes a
    left join precios p on p.juego = r.juego and p.paquete = r.paquete
   where a.id = 1 and r.usuario is not null and r.estado = 'completado' and r.juego = 'giftcards'
     and coalesce(p.fichas, greatest(1, floor(coalesce(r.precio, 0) / a.bs_por_ficha))::integer) > 0
  on conflict (id_pedido, motivo) do nothing
  returning usuario, cambio
)
insert into juego_fichas (usuario, fichas)
select usuario, sum(cambio)::integer from dadas group by usuario
on conflict (usuario) do update
  set fichas = juego_fichas.fichas + excluded.fichas, actualizado = now();
