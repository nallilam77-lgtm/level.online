-- LEVEL UP · Solo los pedidos entregados generan comisión para creadores.
-- Ejecutar una vez en Supabase → SQL Editor. Es idempotente.
--
-- Las solicitudes de verificación manual se guardan como "pendiente" (Recibido).
-- Antes, el trigger las contaba como venta antes de comprobar el pago, y al rechazarlas
-- no revertía la comisión. Esta migración revierte los pedidos ya contados que no estén
-- completados, conserva pagos históricos y deja esas filas listas para contarse si luego
-- se aprueban y la recarga efectivamente se completa.

begin;

create or replace function public.codigos_solo_suben()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if (new.usos < old.usos or new.ventas_bs < old.ventas_bs or new.comision_usd < old.comision_usd)
     and current_setting('levelup.codigos_reversion', true) is distinct from 'on' then
    raise exception 'usos, ventas_bs y comision_usd de un código solo pueden subir (%)', old.codigo
      using errcode = '23514';
  end if;
  new.actualizado := now();
  return new;
end;
$$;

create or replace function public.codigos_contar_venta()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_creador text;
  v_tasa numeric;
  v_bs numeric;
  v_usd numeric;
begin
  -- Reversión automática: una entrega que luego pasa a problema/reembolso deja de sumar.
  if tg_op = 'UPDATE' then
    if old.codigo_contado and old.estado = 'completado' and new.estado is distinct from 'completado' then
      begin
        select creador into v_creador from public.codigos where codigo = old.codigo_descuento;
        if found then
          v_usd := coalesce(old.comision_usd, 0);
          v_bs := case when old.comision_usd is null and v_creador is not null and coalesce(old.precio, 0) > 0
            then round(old.precio * public.codigos_porcentaje_creador() / 100, 2) else 0 end;
          perform set_config('levelup.codigos_reversion', 'on', true);
          update public.codigos set
            usos = greatest(0, usos - 1),
            ventas_bs = greatest(0, ventas_bs - coalesce(old.precio, 0)),
            comision_usd = greatest(0, comision_usd - v_usd),
            pendiente_usd = least(pendiente_usd, greatest(
              0, comision_usd - v_usd
                - coalesce((select sum(monto_usd) from public.codigos_pagos where codigo = old.codigo_descuento), 0)
            )),
            por_convertir_bs = greatest(0, por_convertir_bs - v_bs)
          where codigo = old.codigo_descuento;
        end if;
        update public.recargas set codigo_contado = false, comision_usd = null
         where id_pedido = old.id_pedido and codigo_contado;
      exception when others then
        raise warning 'codigos_contar_venta: no se pudo revertir (%) : %', old.id_pedido, sqlerrm;
      end;
      return null;
    end if;
  end if;

  if new.codigo_descuento is null or new.codigo_contado or new.estado is distinct from 'completado' then
    return null;
  end if;
  begin
    update recargas set codigo_contado = true
     where id_pedido = new.id_pedido and not codigo_contado;
    if not found then return null; end if;

    select creador into v_creador from codigos where codigo = new.codigo_descuento;
    if not found then return null; end if;
    v_tasa := codigos_tasa();
    if v_creador is not null and coalesce(new.precio, 0) > 0 then
      v_bs := round(new.precio * codigos_porcentaje_creador() / 100, 2);
      v_usd := case when v_tasa is not null then round(v_bs / v_tasa, 4) end;
    end if;

    update codigos set
      usos = usos + 1,
      ventas_bs = ventas_bs + coalesce(new.precio, 0),
      comision_usd = comision_usd + coalesce(v_usd, 0),
      pendiente_usd = pendiente_usd + coalesce(v_usd, 0),
      por_convertir_bs = por_convertir_bs + case when v_usd is null then coalesce(v_bs, 0) else 0 end
     where codigo = new.codigo_descuento;
    if v_usd is not null then
      update recargas set comision_usd = v_usd where id_pedido = new.id_pedido;
    end if;
  exception when others then
    raise warning 'codigos_contar_venta (%): %', new.id_pedido, sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function public.codigos_contar_venta() from public, anon, authenticated;

drop trigger if exists codigos_contar_venta on public.recargas;
drop trigger if exists codigos_contar_venta_insert on public.recargas;
drop trigger if exists codigos_contar_venta_update on public.recargas;
create trigger codigos_contar_venta_insert after insert on public.recargas
  for each row when (new.codigo_descuento is not null and not new.codigo_contado)
  execute function public.codigos_contar_venta();
create trigger codigos_contar_venta_update after update of estado, codigo_descuento on public.recargas
  for each row when (new.codigo_descuento is not null and (not new.codigo_contado or old.codigo_contado))
  execute function public.codigos_contar_venta();

-- Permite que esta transacción revierta exclusivamente comisiones asociadas a pedidos no entregados.
select set_config('levelup.codigos_reversion', 'on', true);

with invalidas as (
  select r.codigo_descuento as codigo,
         count(*)::integer as usos,
         coalesce(sum(r.precio), 0) as ventas_bs,
         coalesce(sum(r.comision_usd), 0) as comision_usd,
         coalesce(sum(
           case when r.comision_usd is null and k.creador is not null and coalesce(r.precio, 0) > 0
             then round(r.precio * public.codigos_porcentaje_creador() / 100, 2)
             else 0
           end
         ), 0) as comision_bs
    from public.recargas r
    join public.codigos k on k.codigo = r.codigo_descuento
   where r.codigo_contado
     and r.estado is distinct from 'completado'
   group by r.codigo_descuento
)
update public.codigos c
   set usos = greatest(0, c.usos - i.usos),
       ventas_bs = greatest(0, c.ventas_bs - i.ventas_bs),
       comision_usd = greatest(0, c.comision_usd - i.comision_usd),
       pendiente_usd = least(
         c.pendiente_usd,
         greatest(
           0,
           c.comision_usd - i.comision_usd
             - coalesce((select sum(p.monto_usd) from public.codigos_pagos p where p.codigo = c.codigo), 0)
         )
       ),
       por_convertir_bs = greatest(0, c.por_convertir_bs - i.comision_bs)
  from invalidas i
 where c.codigo = i.codigo;

-- Al quedar rechazado o pendiente de entrega, deja de estar contado. Si se aprueba después,
-- solo volverá a generar comisión cuando su estado llegue a "completado".
update public.recargas
   set codigo_contado = false,
       comision_usd = null
 where codigo_contado
   and estado is distinct from 'completado';

-- Mantiene el filtro del mínimo semanal de creadores alineado con las ventas entregadas.
create or replace function public.creadores_ventas_entre(p_codigo text, p_ini timestamptz, p_fin timestamptz)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int
    from public.recargas
   where codigo_descuento = p_codigo and codigo_contado and estado = 'completado'
     and creado >= p_ini and creado < p_fin;
$$;
revoke execute on function public.creadores_ventas_entre(text, timestamptz, timestamptz)
  from public, anon, authenticated;

-- El panel no muestra como movimiento una solicitud pendiente o rechazada.
create or replace function public.codigos_panel_de(p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  k codigos%rowtype;
  v_tasa numeric := codigos_tasa();
  v_extra numeric;
begin
  select * into k from public.codigos where codigo = p_codigo;
  if not found then return null; end if;
  v_extra := case when v_tasa is not null then k.por_convertir_bs / v_tasa else 0 end;
  return jsonb_build_object(
    'encontrado', true,
    'codigo', k.codigo,
    'activo', k.activo,
    'porcentaje', codigos_porcentaje_creador(),
    'usos', k.usos,
    'ventasBs', k.ventas_bs,
    'comisionTotalUsd', round(k.comision_usd + v_extra, 2),
    'pendienteUsd', round(k.pendiente_usd + v_extra, 2),
    'tasa', v_tasa,
    'movimientos', (
      select coalesce(jsonb_agg(m order by m.creado desc), '[]'::jsonb) from (
        select r.creado,
               to_char(r.creado at time zone 'America/Caracas', 'DD/MM/YYYY HH24:MI') as fecha,
               r.juego,
               coalesce(r.precio, 0) as "ventaBs",
               round(r.comision_usd, 2) as "comisionUsd"
          from public.recargas r
         where r.codigo_descuento = k.codigo
           and r.codigo_contado
           and r.estado = 'completado'
         order by r.creado desc
         limit 10
      ) m
    )
  );
end;
$$;
revoke execute on function public.codigos_panel_de(text) from public, anon, authenticated;

commit;
