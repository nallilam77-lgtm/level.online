-- LEVEL UP · Solo procesar pagos recibidos hoy (hora de Venezuela).
-- Ejecutar después de supabase/pagos.sql y supabase/pagos-manual.sql. Idempotente.
--
-- La fecha disponible es pagos.recibido (cuándo MacroDroid/Supabase recibió el aviso), no la fecha
-- real que muestra el banco. Un aviso tardío recibido hoy se considera recibido hoy.
-- No borra pedidos: bloquea su uso y deja los pendientes antiguos para rechazo/soporte.

begin;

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
     and (p_nuevo not in ('en_proceso', 'por_completar') or recibido >= pagos_inicio_hoy_ve());
  if found then return true; end if;
  return p_nuevo = 'usado' and exists (select 1 from pagos where referencia = v_ref and estado = 'usado');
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
  v_hoy timestamptz := pagos_inicio_hoy_ve();
begin
  if p_ultimos5 !~ '^\d{5}$' then
    return jsonb_build_object('encontrado', false, 'motivo', 'formato');
  end if;

  -- Un reintento del mismo pedido solo reutiliza el pago si fue recibido hoy.
  if p_id_pedido is not null then
    select * into v from pagos
     where id_pedido = p_id_pedido and estado = 'en_proceso' and right(referencia, 5) = p_ultimos5
     limit 1;
    if found then
      if v.recibido < v_hoy then return jsonb_build_object('encontrado', false, 'motivo', 'dia_anterior'); end if;
      return jsonb_build_object('encontrado', true, 'referencia', v.referencia, 'monto', v.monto, 'repetido', true);
    end if;
  end if;

  select * into v from pagos
   where right(referencia, 5) = p_ultimos5
     and estado = 'verificado'
     and recibido >= v_hoy
   order by recibido desc
   limit 1
   for update skip locked;
  if found then
    update pagos set estado = 'en_proceso', id_pedido = left(p_id_pedido, 80),
           juego = left(p_juego, 30), tomado = now()
     where id = v.id;
    return jsonb_build_object('encontrado', true, 'referencia', v.referencia, 'monto', v.monto, 'repetido', false);
  end if;

  if exists (
    select 1 from pagos
     where right(referencia, 5) = p_ultimos5 and recibido >= v_hoy
       and estado in ('en_proceso', 'verificado')
  ) then
    return jsonb_build_object('encontrado', false, 'motivo', 'en_proceso');
  end if;
  if exists (
    select 1 from pagos
     where right(referencia, 5) = p_ultimos5 and recibido < v_hoy
       and estado in ('verificado', 'en_proceso', 'por_completar', 'vencido')
  ) then
    return jsonb_build_object('encontrado', false, 'motivo', 'dia_anterior');
  end if;
  if exists (select 1 from pagos where right(referencia, 5) = p_ultimos5 and estado = 'vencido') then
    return jsonb_build_object('encontrado', false, 'motivo', 'vencido');
  end if;
  if exists (select 1 from pagos where right(referencia, 5) = p_ultimos5 and estado = 'por_completar') then
    return jsonb_build_object('encontrado', false, 'motivo', 'por_completar');
  end if;
  if exists (select 1 from pagos where right(referencia, 5) = p_ultimos5 and estado = 'usado') then
    return jsonb_build_object('encontrado', false, 'motivo', 'usado');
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
   where referencia = v_ref and id_pedido = v_id and estado = 'en_proceso' and recibido >= pagos_inicio_hoy_ve();
  if not found then return jsonb_build_object('status', 'error', 'message', 'El pago ya no está en proceso o es de un día anterior'); end if;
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
  if f.creado < pagos_inicio_hoy_ve() then
    update pagos_por_completar set estado = 'vencido', actualizado = now() where id_pedido = f.id_pedido;
    return jsonb_build_object('status', 'success', 'valido', false,
      'message', 'Solo se aceptan pagos recibidos hoy (hora de Venezuela). Este pago parcial es de un día anterior; contacta soporte.');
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

-- Al limpiar, los pagos libres y los pagos parciales de días anteriores dejan de ser procesables.
create or replace function public.pagos_limpiar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoy timestamptz := pagos_inicio_hoy_ve();
  v_borrados integer;
  v_vencidos integer;
  v_viejos integer;
begin
  -- No borrar históricos con monto cero: quedan disponibles para conciliación/auditoría manual.
  delete from pagos where estado = 'usado' and monto > 0 and coalesce(usado, tomado, recibido) < v_hoy;
  get diagnostics v_borrados = row_count;
  -- No alterar el estado de históricos con monto cero: se revisan manualmente en conciliación.
  update pagos set estado = 'vencido' where estado = 'verificado' and recibido < v_hoy and monto > 0;
  get diagnostics v_vencidos = row_count;
  delete from pagos where estado = 'vencido' and monto > 0 and recibido < now() - interval '7 days';
  get diagnostics v_viejos = row_count;
  update pagos_por_completar set estado = 'vencido', actualizado = now()
   where estado = 'pendiente' and (vence < now() or creado < v_hoy);
  delete from pagos_por_completar where estado <> 'pendiente' and actualizado < now() - interval '7 days';
  return jsonb_build_object('usados_borrados', v_borrados, 'vencidos', v_vencidos, 'vencidos_borrados', v_viejos);
end;
$$;
revoke execute on function public.pagos_limpiar() from public, anon, authenticated;
grant execute on function public.pagos_limpiar() to service_role;

commit;
