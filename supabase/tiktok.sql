-- LEVEL UP · TikTok Monedas (códigos región Indonesia) + aceptación obligatoria (2026-12-09).
-- Aditivo e idempotente. Los paquetes se autocrean desde el catálogo de Central One (solo región ID).
-- terms_accepted queda en la orden como respaldo anti-reclamos (modal "Antes de continuar").

begin;

-- Respaldo de la aceptación de la advertencia (VPN Indonesia + no reembolsos).
alter table public.recargas add column if not exists terms_accepted boolean not null default false;

-- recargas también limita juegos: incluir robloxid y tiktok (sin esto el historial falla al guardar).
alter table public.recargas drop constraint if exists recargas_juego_check;
alter table public.recargas add constraint recargas_juego_check check (juego = any (array['freefire','bloodstrike','mobilelegends','roblox','robloxid','tiktok','fcmobile','codmobile','clashroyale','giftcards','arenabreakout','arenabreakoutinfinite','pubgmobile','honorofkings','monsterhunteroutlanders','farlight','marvelrivals','lordsmobile']));

-- La tabla precios limita los juegos con un check: incluir tiktok.
alter table public.precios drop constraint if exists precios_juego_check;
alter table public.precios add constraint precios_juego_check check (juego = any (array['freefire','bloodstrike','mobilelegends','roblox','robloxid','tiktok','fcmobile','codmobile','clashroyale','giftcards','arenabreakout','arenabreakoutinfinite','pubgmobile','honorofkings','monsterhunteroutlanders','farlight','marvelrivals','lordsmobile']));

-- Autocreación de paquetes TikTok (solo región ID, con stock y costo). Idempotente.
create or replace function public.tiktok_autopaquetes()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  insert into precios (juego, paquete, producto, cantidad, activo, orden)
  select 'tiktok', c.nombre, c.producto, 1, true,
         (select coalesce(max(orden), 0) from precios where juego = 'tiktok')
           + row_number() over (order by c.costo_usd)
    from centralone_catalogo c
   where c.juego = 'tiktok' and c.en_stock and c.costo_usd is not null
     and not exists (select 1 from precios p where p.juego = 'tiktok' and p.producto = c.producto);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.tiktok_autopaquetes() from public, anon, authenticated;
grant execute on function public.tiktok_autopaquetes() to service_role;

-- Nombres visibles por equivalencia en monedas (el producto de Central One sigue siendo el IDR).
update public.precios set paquete = '80 Monedas de TikTok', actualizado = now() where juego = 'tiktok' and paquete = '20000 IDR';
update public.precios set paquete = '210 Monedas de TikTok', actualizado = now() where juego = 'tiktok' and paquete = '50000 IDR';

-- El panel puede editar paquetes de tiktok (cantidad 1, como los demás de Central One).
create or replace function public.admin_precio_guardar(p_id bigint, p_juego text, p_paquete text, p_producto text,
  p_cantidad integer default 1, p_precio_manual numeric default null, p_activo boolean default true, p_orden integer default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  v_paquete text := trim(coalesce(p_paquete, ''));
  v_producto text := nullif(lower(trim(coalesce(p_producto, ''))), '');
  v_id bigint;
begin
  perform admin_revisar();
  if p_juego not in ('freefire','bloodstrike','mobilelegends','roblox','robloxid','tiktok','fcmobile','codmobile','clashroyale','giftcards',
                     'arenabreakout','arenabreakoutinfinite','pubgmobile','honorofkings',
                     'monsterhunteroutlanders','farlight','marvelrivals','lordsmobile') then
    raise exception 'Juego no valido.' using errcode = '22023';
  end if;
  if length(v_paquete) < 1 or length(v_paquete) > 80 then raise exception 'Nombre de paquete invalido.' using errcode = '22023'; end if;
  if v_producto is not null and v_producto !~ '^[0-9a-f-]{36}$' then raise exception 'Producto invalido.' using errcode = '22023'; end if;
  if coalesce(p_cantidad,1) < 1 or coalesce(p_cantidad,1) > 10 then raise exception 'Cantidad 1 a 10.' using errcode = '22023'; end if;
  if p_juego in ('roblox','robloxid','tiktok','giftcards','arenabreakout','arenabreakoutinfinite','pubgmobile','honorofkings','monsterhunteroutlanders','farlight','marvelrivals','lordsmobile')
     and coalesce(p_cantidad,1) <> 1 then raise exception 'Cantidad 1 para este juego.' using errcode = '22023'; end if;
  if p_precio_manual is not null and p_precio_manual <= 0 then raise exception 'Precio mayor que 0.' using errcode = '22023'; end if;
  if v_producto is null and p_precio_manual is null then raise exception 'Sin producto necesita precio manual.' using errcode = '22023'; end if;
  if exists (select 1 from precios where juego = p_juego and paquete = v_paquete and id is distinct from p_id) then
    raise exception 'Ya hay un paquete llamado % en este juego.', v_paquete using errcode = '23505';
  end if;
  if p_id is null then
    insert into precios (juego, paquete, producto, cantidad, precio_manual, activo, orden, seccion)
    values (p_juego, v_paquete, v_producto, coalesce(p_cantidad,1), round(p_precio_manual,2), coalesce(p_activo,true),
            coalesce(p_orden,(select coalesce(max(orden),0)+1 from precios where juego = p_juego)),
            case when p_juego = 'robloxid' then 'robux' else null end)
    returning id into v_id;
  else
    update precios set paquete = v_paquete, producto = v_producto, cantidad = coalesce(p_cantidad,1),
           precio_manual = round(p_precio_manual,2), activo = coalesce(p_activo,activo),
           orden = coalesce(p_orden,orden), actualizado = now()
     where id = p_id and juego = p_juego returning id into v_id;
    if v_id is null then raise exception 'No existe ese paquete.' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.admin_precio_guardar(bigint,text,text,text,integer,numeric,boolean,integer) from public, anon;
grant execute on function public.admin_precio_guardar(bigint,text,text,text,integer,numeric,boolean,integer) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
