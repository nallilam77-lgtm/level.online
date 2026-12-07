-- Habilita las ocho tiendas nuevas de Central One.
-- Correr DESPUÉS de precios.sql, secciones.sql, tienda.sql, minijuego.sql,
-- manuales.sql y giftcards_migracion.sql. Se puede volver a ejecutar.

alter table public.precios drop constraint if exists precios_juego_check;
alter table public.precios add constraint precios_juego_check
  check (juego in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'fcmobile', 'codmobile',
    'clashroyale', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
  ));

alter table public.recargas drop constraint if exists recargas_juego_check;
alter table public.recargas add constraint recargas_juego_check
  check (juego in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'fcmobile', 'codmobile',
    'clashroyale', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
  ));

-- Todas estas tiendas venden un producto por paquete. No se permiten cantidades múltiples.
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
  if p_juego not in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'fcmobile', 'codmobile',
    'clashroyale', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
  ) then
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
  if p_juego in (
    'roblox', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
  ) and coalesce(p_cantidad, 1) <> 1 then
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
    select 1 from precios where juego = p_juego and paquete = v_paquete and id is distinct from p_id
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

-- Las recargas de estas tiendas también acreditan las fichas del minijuego.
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
  if new.usuario is null or new.juego not in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'giftcards',
    'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
    'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
  ) then
    return new;
  end if;
  if new.estado = 'completado' and (tg_op = 'INSERT' or old.estado is distinct from 'completado') then
    begin
      select p.fichas into v_manual from precios p where p.juego = new.juego and p.paquete = new.paquete;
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
        update juego_fichas set fichas = fichas - v_fichas, actualizado = now() where usuario = new.usuario;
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
      from unnest(array[
        'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'giftcards',
        'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
        'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile'
      ]) j
    ) t;
$$;
revoke execute on function public.fichas_por_paquete() from public, anon, authenticated;
grant execute on function public.fichas_por_paquete() to service_role;


-- Paquetes iniciales del cat?logo autenticado, filtrados por disponibilidad de arte y regi?n.
-- El nombre comercial se mantiene dentro del l?mite de 60 caracteres del validador de recarga.
-- Los costos/stock llegan al pulsar ?Traer productos?; el precio final usa tasa y ganancia del panel.
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('arenabreakout', 'Pase avanzado mensual', '0c3e488e-3666-431d-9676-44bb6c1bc43b', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('arenabreakout', 'Pase premium mensual', '1dc610a1-19a7-4cfd-abaf-79f1f7352a90', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('arenabreakout', 'Pase premium trimestral', 'ae006899-d9a5-424f-b5c8-af965ee61362', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('arenabreakoutinfinite', 'Pase avanzado', 'cd940bf7-44c8-467d-ac2f-39fc62bfd3fc', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('arenabreakoutinfinite', 'Pase premium', '9f2e1d85-bbdd-47bd-901a-40de00c6ba9e', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 60 UC', '8bedca14-2c9e-4aeb-a8ea-cd414246abe0', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 60 UC (código Midasbuy)', '98927826-63bd-4400-b9e1-7b8e1e2f6497', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 60 WOW Coins', 'e3a5f720-8a66-4ce3-8dd6-88141d539f2d', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 325 UC', 'e308fead-31e4-4ba4-b706-9324b3325887', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 325 UC (código Midasbuy)', 'baf4241e-9812-4401-9bde-779d360061c0', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 325 WOW Coins', '1b38e531-b2b7-4319-998b-4b6f4738f418', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 660 UC', '8faf3c0d-6862-4afe-a6d7-e3d46fcf078f', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 660 UC (código Midasbuy)', 'd6d0de2a-cf0d-4d2b-8dc7-caef2a954c79', 1, null, 8, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 660 WOW Coins', 'a5197d82-5b5d-4f8b-9850-e6d65b44bc1a', 1, null, 9, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 1800 UC', 'cb69a700-f94b-4b2f-accd-35f35c6a7bb9', 1, null, 10, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 1800 UC (código Midasbuy)', '58771d2e-45a2-4ad4-aec9-a6e64019a51f', 1, null, 11, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 1800 WOW Coins', '85a09dd0-d45d-4a3c-a40f-e878d0f46cb2', 1, null, 12, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 3850 UC', '3fad1f5c-ab4e-48c0-96c5-0c88ea5716fa', 1, null, 13, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 3850 UC (código Midasbuy)', '790d940b-a06b-44dd-b831-8e26698b15a5', 1, null, 14, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 3850 WOW Coins', '12de1a93-363a-45d3-8582-11d052a93665', 1, null, 15, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 8100 UC', 'bc7423a9-3b4a-47ec-bbe5-0ea854071866', 1, null, 16, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 8100 UC (código Midasbuy)', '007b3142-428a-4c7e-9a25-b9a2cb67cdf1', 1, null, 17, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 8100 WOW Coins', '865240be-8624-4bfb-8cc9-a00402f859fd', 1, null, 18, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 16200 UC (código Midasbuy)', 'ad307727-7ac0-40a0-96e4-539bfe785de1', 1, null, 19, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 24300 UC (código Midasbuy)', '21a0f96d-3ddc-46ab-b9c0-ea744beba065', 1, null, 20, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 32400 UC (código Midasbuy)', '07dc57c0-6b34-40fb-9d43-2b17f2f3b4fb', 1, null, 21, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · 40500 UC (código Midasbuy)', '21f74a7b-1805-4af6-bdd1-c99fc52dc8e6', 1, null, 22, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · Elite Pass LV1-50', '94789b2f-5bee-4168-82b3-1b4d5cb4805c', 1, null, 23, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · Elite Pass LV1-100', '8083ac36-0e4b-4da5-932e-e3b78d946577', 1, null, 24, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('pubgmobile', 'PUBG Mobile · Elite Pass Plus LV1-100', '9f636584-3649-44ce-8d79-51260acccaa0', 1, null, 25, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 16 TOKENS', 'f76c02f5-84a3-4b9e-b552-0993085f32a0', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 80 TOKENS', '6d99c366-b2fc-4803-ab9b-fc7b4f71dd22', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 240 TOKENS', '1c3eda19-8a25-4cab-a5fb-5b3d1a6a2002', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 400 TOKENS', 'f939c2fb-4ccc-48e3-82a8-1089a0c9c4f0', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 560 TOKENS', 'fa33b76b-caa3-4964-baa9-d00e4ac7af0a', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 830 TOKENS', '1b6a30e7-6911-458d-a9d2-653259a31351', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 1245 TOKENS', '0619dc02-9608-4378-a72e-09b85e331e96', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 2508 TOKENS', 'f7bb0f9a-86b8-414e-9f40-36ceeca55c35', 1, null, 8, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 4180 TOKENS', 'acc130a9-2f75-4346-9fae-cdcb821e7909', 1, null, 9, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'C?digo ? 8360 TOKENS', 'e2cc3967-4203-4c28-b0a5-d68fc25bc21d', 1, null, 10, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 16', '9f3817a2-a395-4324-b5c8-3c2aba407749', 1, null, 11, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 16 Tokens', '1b99fcc6-3057-4433-bc03-0c894ac23672', 1, null, 12, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 80', 'c3aafd3f-f602-4e23-a015-1999c794cd79', 1, null, 13, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 80 Tokens', '91c1ebc0-35d9-46c8-bd81-32e4e139beaa', 1, null, 14, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 240', 'f64fc207-ecb4-49c0-9d6c-6deff9502e91', 1, null, 15, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 240 Tokens', 'c2cdd62d-2af9-4fd6-a708-b8c1957872d7', 1, null, 16, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 400', 'b1a3edb1-dfc0-4e4c-a169-3156b1acf24f', 1, null, 17, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 400 Tokens', '1864d74c-aea0-4aac-881c-611d8696d5fe', 1, null, 18, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 560', '40bf2360-f948-4b86-a74b-798c839038c2', 1, null, 19, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 560 Tokens', '8560fa8e-e8aa-4cc8-8bff-b0bb18f2b7d1', 1, null, 20, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 830', '37f5627c-d420-4870-89f3-7b7db358642a', 1, null, 21, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 830 Tokens', '63834a96-732d-4344-99dc-b7fb0084f223', 1, null, 22, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 1245', 'e7ef6d3b-4b3d-450f-a891-a23d29b56b7f', 1, null, 23, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 1245 Tokens', 'd7cbdcd6-a034-4163-80a5-cdbc7026cd5d', 1, null, 24, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 2508', '1a04a619-71fd-4c9e-a883-b0ea8db37b1b', 1, null, 25, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 2508 Tokens', '3ae6f64c-ff9b-4911-bd98-cf931ac7afc8', 1, null, 26, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 4180', '22ed6ce1-bf1f-4a80-8404-1d95ed4b5c71', 1, null, 27, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 4180 Tokens', '6706109c-0b90-4f07-8f3e-45cec7c47db7', 1, null, 28, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 8360', '3087b613-a926-4a39-8d73-804815d7cd51', 1, null, 29, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · 8360 Tokens', 'e84a345c-6278-48b3-9140-f24918d40a0a', 1, null, 30, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Double Token Lucky Bag', '4dc4ffe1-0f8a-44a3-a717-97c2c4b0cf99', 1, null, 31, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Honor Point Value Pack', 'ead0c754-ca3c-4813-968d-a69328230f35', 1, null, 32, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Premium Purchase Rebate Pack', '553c7913-d234-4ab3-bea8-aa0c608d6b04', 1, null, 33, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Standard Purchase Rebate Pack', '18eab674-ecb0-406b-ab9a-ef7e55bb5bbc', 1, null, 34, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Weekly Card', '2d340bce-0bd3-4197-a440-59347c26816f', 1, null, 35, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('honorofkings', 'Honor of Kings · Weekly Card Plus', '56883290-5ec5-4ee5-b207-7c6b4141cedc', 1, null, 36, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '67 Crimson Crest Coins (60 + 7 de bono)', 'd8301f9a-8cb0-442b-9b51-a26d237365b6', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '338 Crimson Crest Coins (300 + 38 de bono)', '2ba710ef-874d-4017-99f1-b239c447e3b4', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '1128 Crimson Crest Coins (980 + 148 de bono)', '8a21164f-c50b-40c9-9b83-8b44682cbf73', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '1478 Crimson Crest Coins (1280 + 198 de bono)', 'a5c1403a-0a28-43a8-bfe0-5070285af9fb', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '2320 Crimson Crest Coins (1980 + 340 de bono)', 'dae7c6cc-4f20-4037-b985-9cb8160c780d', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '3980 Crimson Crest Coins (3280 + 700 de bono)', '18ff39cd-d480-41f2-8141-98494a15a03d', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('monsterhunteroutlanders', '8280 Crimson Crest Coins (6480 + 1800 de bono)', '0d347462-3871-4eb0-a3ea-49f50aa919e7', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 5', 'f6d95349-bc07-44ea-8e0e-91120c57643f', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 10', '85975378-54c0-4490-8022-47e8816573c4', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 20', '64743645-3e36-4e3f-9941-d0526a87f2e1', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 30', '47bdd711-31ba-447f-a4b4-cebefd8e419d', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 40', '3d3fe208-30f0-4492-895c-988be6c8345a', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 50', '243042cc-f259-4389-8b4f-9fe20c641254', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 60', '11014688-37a6-4e2a-9a19-67aa0bc1318a', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 80', 'a13ffad9-2f3b-41ff-8b32-65ce13fae828', 1, null, 8, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 100', '00dd0dc7-0302-4cad-90f2-1afaa2984ba4', 1, null, 9, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 165', '228424d9-b699-4a5e-8504-d064c4d6db78', 1, null, 10, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 220', 'baf23202-3958-419e-b82f-7abe245722b2', 1, null, 11, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 330', 'b141256a-a13c-4bfc-8be5-6ffad068099d', 1, null, 12, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 880', '15d0b86c-2398-48dc-9cc5-2f1e5ef454be', 1, null, 13, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 2240', '3eccc253-a42d-4abd-8aa0-12faa42c71cc', 1, null, 14, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('farlight', 'Farlight 84 · 4700', 'd8bf2411-d6af-4e07-9164-10f46a22e70b', 1, null, 15, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 100', 'a25b3ea0-2ff9-4195-918a-162c734f0744', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 500', '34c0a4c4-5ae3-4daf-8d08-25625659d38f', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 1000', '8a00965e-f336-42a0-af08-5eaa43a77912', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 2180', '66e30ffb-8b1d-42c4-ade9-bf0ecff8c7b6', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 5680', '9c8290df-b4e5-4ced-8cb2-7088361f3eb5', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · 11680', '751841ef-0e1e-4034-84a0-9899db5635e2', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('marvelrivals', 'Marvel Rivals · Pick-Up Bundle', '122c594d-7baf-4747-9910-f2007a756de9', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 395 Diamantes', '25874ae9-c09f-4d0f-92e5-01811ca97b2a', 1, null, 1, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 785 Diamantes', 'fede242b-b43f-4db5-910b-78a8ca1cf457', 1, null, 2, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 1179 Diamantes', '99739895-1468-4a9e-b801-c03b3ed09a0f', 1, null, 3, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 1964 Diamantes', '244041b7-c449-4b08-a05c-c026c072adaf', 1, null, 4, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 3928 Diamantes', 'd66e16b1-cc52-4e49-8a33-3319cd58653f', 1, null, 5, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 7857 Diamantes', 'e65def36-c449-472d-b577-12615eafa97c', 1, null, 6, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 11785 Diamantes', '4e733503-551f-4e14-af22-f7b637dadf94', 1, null, 7, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · 19642 Diamantes', 'b5e05ed4-7084-4a2a-80f3-56ccd56b1be6', 1, null, 8, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · Pase Mensual de Diamantes', 'a4146004-8d84-418d-99b0-e3d8a127148a', 1, null, 9, true) on conflict (juego, paquete) do nothing;
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo) values ('lordsmobile', 'Lords Mobile · Pase Semanal de Diamantes', '9464acd0-dc75-4d52-afa8-e3051484718e', 1, null, 10, true) on conflict (juego, paquete) do nothing;
