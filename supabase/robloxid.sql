-- LEVEL UP · Roblox por ID (Robux directos al usuario) con 5% de ganancia (2026-12-09).
-- Aditivo e idempotente. Los paquetes se autocrean desde el catálogo de Central One (solo productos
-- directos, requires_target) y el precio = costo × tasa × (1 + 5%). El resto de juegos sigue con la
-- ganancia global (ganancia_pct).

begin;

-- Ganancia por juego: configuracion "ganancia_<juego>" si existe; si no, la global.
create or replace function public.precios_de(p_juego text)
returns table (id bigint, paquete text, producto text, cantidad smallint, precio_manual numeric, costo_usd numeric,
               precio_calculado numeric, precio numeric, en_stock boolean, stock integer, visto timestamptz,
               orden smallint, activo boolean, fichas_manual integer, fichas integer, precio_cobro numeric)
language sql
stable
security definer
set search_path = public
as $$
  with conf as (select codigos_tasa() as tasa,
                       coalesce(
                         (select case when jsonb_typeof(valor) = 'number' and (valor #>> '{}')::numeric >= 0
                                      then (valor #>> '{}')::numeric end
                            from configuracion where clave = 'ganancia_' || p_juego),
                         precios_ganancia()) as ganancia,
                       (select bs_por_ficha from juego_ajustes where id = 1) as bs_ficha),
  base as (
    select p.id, p.paquete, p.producto, p.cantidad, p.precio_manual, p.orden, p.activo, p.fichas,
           c.costo_usd, c.costo_anterior, c.costo_cambio, c.en_stock as c_stock, c.stock as c_cantidad, c.visto as c_visto,
           case when c.costo_usd is not null and conf.tasa is not null and conf.ganancia is not null
                then round(c.costo_usd * p.cantidad * conf.tasa * (1 + conf.ganancia / 100), 2) end as calculado,
           case when c.costo_usd is not null and conf.tasa is not null and conf.ganancia is not null
                then round(least(c.costo_usd, case when c.costo_cambio > now() - interval '30 minutes' then c.costo_anterior end)
                           * p.cantidad * conf.tasa * (1 + conf.ganancia / 100), 2) end as calculado_cobro,
           conf.bs_ficha
      from precios p cross join conf left join centralone_catalogo c on c.producto = p.producto
     where p.juego = p_juego
  )
  select b.id, b.paquete, b.producto, b.cantidad, b.precio_manual, b.costo_usd, b.calculado,
         coalesce(b.precio_manual, b.calculado),
         case when b.producto is null then true else coalesce(b.c_stock, false) end,
         b.c_cantidad, b.c_visto, b.orden, b.activo, b.fichas,
         coalesce(b.fichas, case when coalesce(b.precio_manual, b.calculado) > 0 and b.bs_ficha > 0
                                 then greatest(1, floor(coalesce(b.precio_manual, b.calculado) / b.bs_ficha))::integer end),
         coalesce(b.precio_manual, b.calculado_cobro)
    from base b
   order by b.orden, b.id;
$$;
revoke execute on function public.precios_de(text) from public, anon, authenticated;
grant execute on function public.precios_de(text) to service_role;

-- 5% de ganancia para Roblox por ID.
insert into configuracion (clave, valor, publico, actualizado)
select 'ganancia_robloxid', '5'::jsonb, false, now()
where not exists (select 1 from configuracion where clave = 'ganancia_robloxid');

-- Autocreación de paquetes desde el catálogo (solo directos con stock y costo). Idempotente.
create or replace function public.robloxid_autopaquetes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  insert into precios (juego, paquete, producto, cantidad, activo, orden)
  select 'robloxid', c.nombre, c.producto, 1, true,
         (select coalesce(max(orden), 0) from precios where juego = 'robloxid')
           + row_number() over (order by c.costo_usd)
    from centralone_catalogo c
   where c.juego = 'robloxid' and c.en_stock and c.costo_usd is not null
     and not exists (select 1 from precios p where p.juego = 'robloxid' and p.producto = c.producto);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.robloxid_autopaquetes() from public, anon, authenticated;
grant execute on function public.robloxid_autopaquetes() to service_role;

-- El panel puede editar paquetes de robloxid (cantidad 1, como los demás de Central One).
create or replace function public.admin_precio_guardar(p_id bigint, p_juego text, p_paquete text, p_producto text,
  p_cantidad integer default 1, p_precio_manual numeric default null, p_activo boolean default true, p_orden integer default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paquete text := trim(coalesce(p_paquete, ''));
  v_producto text := nullif(lower(trim(coalesce(p_producto, ''))), '');
  v_id bigint;
begin
  perform admin_revisar();
  if p_juego not in ('freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'robloxid', 'fcmobile', 'codmobile', 'clashroyale', 'giftcards',
                     'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
                     'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile') then
    raise exception 'Juego no válido.' using errcode = '22023';
  end if;
  if length(v_paquete) < 1 or length(v_paquete) > 80 then
    raise exception 'Escribe el nombre del paquete (máximo 80 letras).' using errcode = '22023';
  end if;
  if v_producto is not null and v_producto !~ '^[0-9a-f-]{36}$' then
    raise exception 'El producto de Central One no es válido.' using errcode = '22023';
  end if;
  if coalesce(p_cantidad, 1) < 1 or coalesce(p_cantidad, 1) > 10 then
    raise exception 'La cantidad va de 1 a 10.' using errcode = '22023';
  end if;
  if p_juego in ('roblox', 'robloxid', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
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
  if exists (select 1 from precios where juego = p_juego and paquete = v_paquete and id is distinct from p_id) then
    raise exception 'Ya hay un paquete llamado "%" en este juego.', v_paquete using errcode = '23505';
  end if;
  if p_id is null then
    insert into precios (juego, paquete, producto, cantidad, precio_manual, activo, orden)
    values (p_juego, v_paquete, v_producto, coalesce(p_cantidad, 1), round(p_precio_manual, 2), coalesce(p_activo, true),
            coalesce(p_orden, (select coalesce(max(orden), 0) + 1 from precios where juego = p_juego)))
    returning id into v_id;
  else
    update precios set paquete = v_paquete, producto = v_producto, cantidad = coalesce(p_cantidad, 1),
           precio_manual = round(p_precio_manual, 2), activo = coalesce(p_activo, activo),
           orden = coalesce(p_orden, orden), actualizado = now()
     where id = p_id and juego = p_juego
    returning id into v_id;
    if v_id is null then raise exception 'No existe ese paquete.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.admin_precio_guardar(bigint, text, text, text, integer, numeric, boolean, integer) from public, anon;
grant execute on function public.admin_precio_guardar(bigint, text, text, text, integer, numeric, boolean, integer) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
