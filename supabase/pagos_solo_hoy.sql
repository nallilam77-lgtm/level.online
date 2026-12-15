-- LEVEL UP · Política de pagos (el nombre del archivo es histórico).
-- Los pagos libres se aceptan durante 3 días desde pagos.recibido. No se eliminan filas de pagos,
-- pagos incompletos ni huellas de referencias usadas. Ejecutar después de pagos.sql,
-- pagos-manual.sql y margen-1bs.sql. Idempotente.
--
-- La fecha disponible es pagos.recibido (cuándo MacroDroid/Supabase recibió el aviso), no la fecha real del banco.
-- Un pago usado siempre se rechaza; una referencia con pago libre anterior al plazo queda vencida, no se borra.

begin;

drop index if exists public.pagos_usados_ultimos5;
create index pagos_usados_ultimos5 on public.pagos_usados ((right(referencia, 6)), usado desc);

-- El panel muestra referencias usadas con los mismos últimos 6 en las solicitudes pendientes.
create or replace function public.admin_pagos_usados_por_ultimos5(p_ultimos5 text[])
returns table (referencia text, usado timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  if p_ultimos5 is null or cardinality(p_ultimos5) = 0 or cardinality(p_ultimos5) > 100 then return; end if;
  if exists (select 1 from unnest(p_ultimos5) as x(d) where d !~ '^\d{5,6}$') then return; end if;
  return query
    select distinct on (h.referencia) h.referencia, h.usado
      from (
        select u.referencia, u.usado from pagos_usados u
         where exists (select 1 from unnest(p_ultimos5) as x(d) where right(u.referencia, length(d)) = d)
        union all
        select p.referencia, coalesce(p.usado, p.tomado, p.recibido) from pagos p
         where p.estado = 'usado'
           and exists (select 1 from unnest(p_ultimos5) as x(d) where right(p.referencia, length(d)) = d)
      ) h
     order by h.referencia, h.usado desc
     limit 500;
end;
$$;
revoke execute on function public.admin_pagos_usados_por_ultimos5(text[]) from public, anon;
grant execute on function public.admin_pagos_usados_por_ultimos5(text[]) to authenticated, service_role;

-- Reactiva pagos que la política anterior marcó vencidos, si aún están dentro de las 72 horas.
update pagos set estado = 'verificado', id_pedido = null, tomado = null
 where estado = 'vencido' and monto > 0 and usado is null
   and id_pedido is null and recibido >= now() - interval '3 days';
-- Un pago parcial sigue completándose hasta su vence (48 h), aunque haya cambiado el día.
update pagos_por_completar set estado = 'pendiente', actualizado = now()
 where estado = 'vencido' and vence > now();

create or replace function public.pagos_inicio_hoy_ve()
returns timestamptz
language sql
stable
set search_path = public
as $$
  select date_trunc('day', now() at time zone 'America/Caracas') at time zone 'America/Caracas';
$$;
revoke execute on function public.pagos_inicio_hoy_ve() from public, anon, authenticated;
grant execute on function public.pagos_inicio_hoy_ve() to service_role;

-- También cubre flujos admin que apartan pagos directamente (p. ej. Recarga rápida).
create or replace function public.pagos_cambiar(p_referencia text, p_nuevo text, p_solo_si text default null, p_id_pedido text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := regexp_replace(coalesce(p_referencia, ''), '\D', '', 'g');
begin
  if p_nuevo not in ('verificado', 'en_proceso', 'usado', 'por_completar', 'vencido') then return false; end if;
  update pagos set estado = p_nuevo,
         usado = case when p_nuevo = 'usado' then coalesce(usado, now()) else usado end,
         id_pedido = case when p_nuevo = 'verificado' then null else coalesce(left(p_id_pedido, 80), id_pedido) end,
         tomado = case when p_nuevo = 'verificado' then null else tomado end
    where referencia = v_ref and (p_solo_si is null or estado = p_solo_si) and estado <> 'usado'
      and (p_nuevo not in ('en_proceso', 'por_completar') or recibido >= now() - interval '3 days');
  if found then return true; end if;
  return p_nuevo = 'usado' and (
    exists (select 1 from pagos where referencia = v_ref and estado = 'usado')
    or exists (select 1 from pagos_usados where referencia = v_ref)
  );
end;
$$;
revoke execute on function public.pagos_cambiar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.pagos_cambiar(text, text, text, text) to service_role;

create or replace function public.pagos_tomar(p_ultimos5 text, p_id_pedido text, p_juego text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v pagos%rowtype;
  v_limite timestamptz := now() - interval '3 days';
begin
  if p_ultimos5 !~ '^\d{5,6}$' then
    return jsonb_build_object('encontrado', false, 'motivo', 'formato');
  end if;

  -- Un reintento del mismo pedido reutiliza el pago durante su plazo de 3 días.
  if p_id_pedido is not null then
    select * into v from pagos
     where id_pedido = p_id_pedido and estado = 'en_proceso' and right(referencia, length(p_ultimos5)) = p_ultimos5
     limit 1;
    if found then
      if v.recibido < v_limite then return jsonb_build_object('encontrado', false, 'motivo', 'vencido'); end if;
      return jsonb_build_object('encontrado', true, 'referencia', v.referencia, 'monto', v.monto, 'repetido', true);
    end if;
  end if;

  select * into v from pagos
     where right(referencia, length(p_ultimos5)) = p_ultimos5
       and estado in ('verificado', 'vencido')
       and monto > 0
       and recibido >= v_limite
   order by recibido desc
   limit 1
   for update skip locked;
  if found then
    update pagos set estado = 'en_proceso', id_pedido = left(p_id_pedido, 80),
           juego = left(p_juego, 30), tomado = now()
     where id = v.id;
    return jsonb_build_object('encontrado', true, 'referencia', v.referencia, 'monto', v.monto, 'repetido', false);
  end if;

  if exists (select 1 from pagos where right(referencia, length(p_ultimos5)) = p_ultimos5 and estado = 'en_proceso') then
    return jsonb_build_object('encontrado', false, 'motivo', 'en_proceso');
  end if;
  if exists (select 1 from pagos where right(referencia, length(p_ultimos5)) = p_ultimos5 and estado = 'por_completar') then
    return jsonb_build_object('encontrado', false, 'motivo', 'por_completar');
  end if;
  if exists (select 1 from pagos where right(referencia, length(p_ultimos5)) = p_ultimos5 and estado = 'usado') then
    return jsonb_build_object('encontrado', false, 'motivo', 'usado');
  end if;
  if exists (select 1 from pagos_usados where right(referencia, length(p_ultimos5)) = p_ultimos5) then
    return jsonb_build_object('encontrado', false, 'motivo', 'usado');
  end if;
  if exists (select 1 from pagos where right(referencia, length(p_ultimos5)) = p_ultimos5
              and estado in ('verificado', 'vencido') and recibido < v_limite) then
    return jsonb_build_object('encontrado', false, 'motivo', 'vencido');
  end if;

  perform pagos_anotar_intento(p_ultimos5);
  return jsonb_build_object('encontrado', false, 'motivo', 'no_existe');
end;
$$;
revoke execute on function public.pagos_tomar(text, text, text) from public, anon, authenticated;
grant execute on function public.pagos_tomar(text, text, text) to service_role;

create or replace function public.pagos_guardar_por_completar(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref text := regexp_replace(coalesce(p->>'referencia', ''), '\D', '', 'g');
  v_id text := p->>'idPedido';
begin
  if v_id is null or coalesce(p->>'claveHash', '') !~ '^[a-f0-9]{64}$' or v_ref = '' then
    return jsonb_build_object('status', 'error', 'message', 'Datos inválidos para guardar el pago por completar');
  end if;
  if exists (select 1 from pagos_por_completar where id_pedido = v_id) then
    return jsonb_build_object('status', 'success', 'repetido', true, 'horas', 48);
  end if;
  update pagos set estado = 'por_completar'
   where referencia = v_ref and id_pedido = v_id and estado = 'en_proceso'
     and recibido >= now() - interval '3 days';
  if not found then return jsonb_build_object('status', 'error', 'message', 'El pago ya no está en proceso o pasó el plazo de 3 días'); end if;
  insert into pagos_por_completar (id_pedido, juego, clave_hash, precio, pagado, referencias, datos)
  values (v_id, p->>'juego', p->>'claveHash', round((p->>'precio')::numeric, 2), round((p->>'pagado')::numeric, 2),
          array[v_ref], coalesce(p->'datos', '{}'::jsonb));
  return jsonb_build_object('status', 'success', 'horas', 48);
end;
$$;
revoke execute on function public.pagos_guardar_por_completar(jsonb) from public, anon, authenticated;
grant execute on function public.pagos_guardar_por_completar(jsonb) to service_role;

create or replace function public.pagos_completar(p_clave_hash text, p_ultimos5 text, p_id_pedido text, p_juego text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  f pagos_por_completar%rowtype;
  t jsonb;
  v_pagado numeric;
  v_falta numeric;
  v_resp jsonb;
begin
  select * into f from pagos_por_completar where clave_hash = p_clave_hash for update;
  if not found then
    return jsonb_build_object('status', 'success', 'valido', false, 'message', 'No encontramos este pago por completar. Escríbenos por WhatsApp con tus referencias.');
  end if;
  -- Reintentar el mismo pedido ya completado devuelve la respuesta guardada, sin tomar otro pago.
  if f.estado = 'completo' and f.id_pedido_completo = p_id_pedido and f.respuesta is not null then return f.respuesta; end if;
  if f.estado <> 'pendiente' then
    return jsonb_build_object('status', 'success', 'valido', false, 'message', 'Este pago ya se completó o está en revisión. Si no recibiste tu recarga, escríbenos por WhatsApp.');
  end if;
  if f.vence < now() then
    update pagos_por_completar set estado = 'vencido', actualizado = now() where id_pedido = f.id_pedido;
    return jsonb_build_object('status', 'success', 'valido', false, 'message', 'Pasaron más de 48 horas: escríbenos por WhatsApp con tus referencias para completar tu recarga.');
  end if;
  if array_length(f.referencias, 1) >= 4 then
    return jsonb_build_object('status', 'success', 'valido', false, 'message', 'Ya usaste el máximo de 4 pagos para este pedido: escríbenos por WhatsApp.');
  end if;

  t := pagos_tomar(p_ultimos5, p_id_pedido, p_juego);
  if not (t->>'encontrado')::boolean then
    return jsonb_build_object('status', 'success', 'valido', true, 'encontrado', false, 'motivo', t->>'motivo');
  end if;
  v_pagado := round(f.pagado + (t->>'monto')::numeric, 2);
  v_falta := round(greatest(0, f.precio - v_pagado), 2);
  if v_pagado < f.precio - 1.00 then
    update pagos set estado = 'por_completar' where referencia = t->>'referencia' and estado = 'en_proceso';
    update pagos_por_completar set pagado = v_pagado, referencias = referencias || (t->>'referencia'), actualizado = now()
     where id_pedido = f.id_pedido;
    return jsonb_build_object('status', 'success', 'valido', true, 'encontrado', true, 'completo', false,
      'precio', f.precio, 'pagadoTotal', v_pagado, 'falta', v_falta);
  end if;

  v_resp := (f.datos - 'precio') || jsonb_build_object('status', 'success', 'valido', true, 'encontrado', true, 'completo', true,
    'idPedidoOriginal', f.id_pedido, 'precio', f.precio, 'pagadoTotal', v_pagado,
    'referencias', to_jsonb(f.referencias || (t->>'referencia')), 'version', 3);
  update pagos_por_completar set pagado = v_pagado, referencias = referencias || (t->>'referencia'), estado = 'completo',
         id_pedido_completo = p_id_pedido, respuesta = v_resp, actualizado = now()
   where id_pedido = f.id_pedido;
  update pagos set id_pedido = p_id_pedido where referencia = any(f.referencias);
  return v_resp;
end;
$$;
revoke execute on function public.pagos_completar(text, text, text, text) from public, anon, authenticated;
grant execute on function public.pagos_completar(text, text, text, text) to service_role;

-- Conserva pagos y huellas: solo cambia de estado los pagos libres y parciales que superaron su plazo.
create or replace function public.pagos_limpiar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vencidos integer;
  v_parciales integer;
begin
  -- Recupera los pagos que la política anterior marcó vencidos pero todavía están dentro de las 72 horas.
  update pagos set estado = 'verificado'
   where estado = 'vencido' and recibido >= now() - interval '3 days' and monto > 0
     and usado is null and id_pedido is null;
  update pagos set estado = 'vencido'
   where estado = 'verificado' and recibido < now() - interval '3 days' and monto > 0;
  get diagnostics v_vencidos = row_count;
  update pagos_por_completar set estado = 'vencido', actualizado = now()
   where estado = 'pendiente' and vence < now();
  get diagnostics v_parciales = row_count;
  return jsonb_build_object('usados_borrados', 0, 'vencidos', v_vencidos, 'vencidos_borrados', 0,
    'parciales_vencidos', v_parciales, 'pagos_conservados', true);
end;
$$;
revoke execute on function public.pagos_limpiar() from public, anon, authenticated;
grant execute on function public.pagos_limpiar() to service_role;

-- Las huellas de pagos usados no vencen: aunque alguien borre una fila manualmente, no se podrá reutilizar.
create or replace function public.pagos_limpiar_huellas()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  return null;
end;
$$;
revoke execute on function public.pagos_limpiar_huellas() from public, anon, authenticated;
grant execute on function public.pagos_limpiar_huellas() to service_role;

notify pgrst, 'reload schema';

commit;
