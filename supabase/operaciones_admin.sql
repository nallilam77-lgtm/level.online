-- LEVEL UP · CONTROL OPERATIVO, CONCILIACIÓN Y AUDITORÍA
-- Ejecutar después de tienda.sql, pagos.sql, pagos-manual.sql, codigos.sql,
-- creadores_solo_entregadas.sql, precios.sql, centralone_secuencias.sql y vigilante.sql.
-- Se puede volver a ejecutar.
--
-- La conciliación solo informa; nunca corrige pagos ni saldos automáticamente.
-- Los pedidos y referencias completos permanecen en las tablas operativas; el registro de auditoría
-- guarda únicamente datos mínimos para poder revisar quién cambió un estado y qué cambió.

create table if not exists public.admin_auditoria (
  id          bigint generated always as identity primary key,
  creado      timestamptz not null default now(),
  actor       uuid,
  rol         text not null,
  entidad     text not null,
  entidad_id  text not null,
  accion      text not null,
  detalle     jsonb not null default '{}'::jsonb
);
create index if not exists admin_auditoria_creado on public.admin_auditoria (creado desc);
alter table public.admin_auditoria enable row level security;
revoke all on public.admin_auditoria from public, anon, authenticated;
alter table public.alertas add column if not exists notificada timestamptz;
alter table public.pagos_solicitudes add column if not exists resuelto_por uuid;

-- Registra los hitos importantes. No guarda referencias completas, IP, contraseñas ni datos cifrados.
create or replace function public.admin_auditoria_registrar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_rol text := coalesce(auth.role(), 'sql_editor');
  v_accion text;
  v_id text;
  v_detalle jsonb;
  v_rechazos integer;
  v_clientes integer;
begin
  if tg_table_name = 'pagos_solicitudes' then
    if old.estado is not distinct from new.estado then return new; end if;
    v_actor := coalesce(v_actor, new.resuelto_por);
    v_accion := 'cambio_estado_solicitud';
    v_id := new.id::text;
    v_detalle := jsonb_build_object(
      'ultimos5', new.ultimos5, 'juego', new.juego, 'pedido', new.id_pedido,
      'antes', old.estado, 'despues', new.estado
    );
  elsif tg_table_name = 'recargas' then
    if old.estado is not distinct from new.estado then return new; end if;
    if new.estado not in ('completado', 'problema', 'en_revision', 'reembolsado')
       and old.estado not in ('completado', 'problema', 'en_revision', 'reembolsado') then
      return new;
    end if;
    v_accion := 'cambio_estado_recarga';
    v_id := new.id_pedido;
    v_detalle := jsonb_build_object(
      'juego', new.juego, 'paquete', new.paquete, 'antes', old.estado, 'despues', new.estado,
      'codigo', new.codigo_descuento, 'comisionUsd', new.comision_usd
    );
    if old.codigo_contado and new.estado is distinct from 'completado' then
      insert into public.alertas (clave, tipo, titulo, detalle)
      values (
        'comision_no_entregada:' || new.id_pedido,
        'comision_no_entregada',
        'Se revirtió comisión de una recarga no entregada',
        format('%s · %s · pedido %s pasó de %s a %s. La comisión pendiente se revirtió.',
          new.juego, new.paquete, new.id_pedido, old.estado, new.estado)
      )
      on conflict (clave) do update set creada = now(), vista = null, detalle = excluded.detalle;
    elsif new.estado = 'completado' then
      update public.alertas set vista = now()
       where clave = 'comision_no_entregada:' || new.id_pedido and vista is null;
    end if;
    if new.estado = 'problema' and new.motivo_fallo = 'pago_rechazado' and new.codigo_descuento is not null
       and exists (select 1 from public.codigos c where c.codigo = new.codigo_descuento and c.creador is not null) then
      select count(*)::integer,
             count(distinct coalesce(r.usuario::text, r.id_jugador, r.id_pedido))::integer
        into v_rechazos, v_clientes
        from public.recargas r
        join public.codigos c on c.codigo = r.codigo_descuento and c.creador is not null
       where r.codigo_descuento = new.codigo_descuento
         and r.estado = 'problema'
         and r.motivo_fallo = 'pago_rechazado'
         and r.creado > now() - interval '7 days';
      if v_rechazos >= 3 and v_clientes >= 2 then
        insert into public.alertas (clave, tipo, titulo, detalle)
        values (
          'riesgo_creador:' || new.codigo_descuento,
          'riesgo_creador',
          'Revisar referencias rechazadas de un código de creador',
          format('El código %s acumula %s pagos rechazados de %s clientes en 7 días. Revisa antes de pausar o pagar.', new.codigo_descuento, v_rechazos, v_clientes)
        )
        on conflict (clave) do update set creada = now(), vista = null, detalle = excluded.detalle;
      end if;
    end if;
  elsif tg_table_name = 'codigos_pagos' then
    v_accion := 'pago_creador';
    v_id := new.id::text;
    v_detalle := jsonb_build_object('codigo', new.codigo, 'creador', new.creador, 'montoUsd', new.monto_usd);
  elsif tg_table_name = 'codigos' then
    if row(old.creador, old.activo) is not distinct from row(new.creador, new.activo) then return new; end if;
    v_accion := 'cambio_codigo_creador';
    v_id := new.codigo;
    v_detalle := jsonb_build_object(
      'creadorAntes', old.creador, 'creadorDespues', new.creador,
      'activoAntes', old.activo, 'activoDespues', new.activo
    );
  else
    return new;
  end if;

  insert into public.admin_auditoria (actor, rol, entidad, entidad_id, accion, detalle)
  values (v_actor, v_rol, tg_table_name, left(coalesce(v_id, ''), 100), v_accion, coalesce(v_detalle, '{}'::jsonb));
  return new;
end;
$$;
revoke execute on function public.admin_auditoria_registrar() from public, anon, authenticated;

-- Además del bloqueo automático por intentos, genera una notificación push cuando hay tanteo de referencias.
create or replace function public.pagos_anotar_intento(p_ultimos5 text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_distintos integer;
  v_clave text;
begin
  if coalesce(p_ultimos5, '') !~ '^\d{5,6}$' then return; end if;
  insert into public.pagos_intentos (ultimos5) values (left(p_ultimos5, 5));
  delete from public.pagos_intentos where creado < now() - interval '1 hour';
  select count(distinct ultimos5) into v_distintos
    from public.pagos_intentos where creado > now() - interval '10 minutes';
  if v_distintos < 20 then return; end if;

  insert into public.configuracion (clave, valor, publico, actualizado)
  values ('alarma_referencias', jsonb_build_object('desde', now(), 'hasta', now(), 'pico', v_distintos, 'total', v_distintos), false, now())
  on conflict (clave) do update set
    valor = case when configuracion.valor ? 'desde'
      then configuracion.valor || jsonb_build_object('hasta', now(),
             'pico', greatest(coalesce((configuracion.valor->>'pico')::int, 0), v_distintos),
             'total', coalesce((configuracion.valor->>'total')::int, 0) + 1)
      else excluded.valor end,
    actualizado = now();

  v_clave := 'referencias:' || floor(extract(epoch from now()) / 600)::bigint::text;
  insert into public.alertas (clave, tipo, titulo, detalle)
  values (v_clave, 'referencias', 'Posible tanteo de referencias',
          format('%s referencias distintas no encontradas en los últimos 10 minutos. Se aplican bloqueos temporales por intentos repetidos.', v_distintos))
  on conflict (clave) do nothing;
end;
$$;
revoke execute on function public.pagos_anotar_intento(text) from public, anon, authenticated;
grant execute on function public.pagos_anotar_intento(text) to service_role;

-- Entrega las alertas a Web Push una sola vez, aunque las genere un webhook/trigger entre los tics.
create or replace function public.vigilante_pendientes_notificar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_resultado jsonb;
begin
  perform public.vigilante_revisar();
  with pendientes as (
    select id
      from public.alertas
     where vista is null and notificada is null
     order by id
     limit 100
     for update skip locked
  ), marcadas as (
    update public.alertas a set notificada = now()
      from pendientes p
     where a.id = p.id
    returning a.id, a.tipo, a.titulo, a.detalle
  )
  select jsonb_build_object(
    'nuevas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'tipo', tipo, 'titulo', titulo, 'detalle', detalle) order by id)
                          from marcadas), '[]'::jsonb),
    'admins', (select coalesce(jsonb_agg(usuario), '[]'::jsonb) from public.administradores)
  ) into v_resultado;
  return v_resultado;
end;
$$;
revoke execute on function public.vigilante_pendientes_notificar() from public, anon, authenticated;
grant execute on function public.vigilante_pendientes_notificar() to service_role;

drop trigger if exists admin_auditoria_solicitudes on public.pagos_solicitudes;
create trigger admin_auditoria_solicitudes
  after update of estado on public.pagos_solicitudes
  for each row execute function public.admin_auditoria_registrar();

drop trigger if exists admin_auditoria_recargas on public.recargas;
create trigger admin_auditoria_recargas
  after update of estado on public.recargas
  for each row execute function public.admin_auditoria_registrar();

drop trigger if exists admin_auditoria_pago_creador on public.codigos_pagos;
create trigger admin_auditoria_pago_creador
  after insert on public.codigos_pagos
  for each row execute function public.admin_auditoria_registrar();

drop trigger if exists admin_auditoria_codigo on public.codigos;
create trigger admin_auditoria_codigo
  after update of creador, activo on public.codigos
  for each row execute function public.admin_auditoria_registrar();

-- Vista consolidada del estado de precios, colas, webhooks y bloqueos.
create or replace function public.admin_operaciones_salud()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tasa numeric := codigos_tasa();
  v_ganancia numeric := precios_ganancia();
  v_catalogo timestamptz;
  v_webhook timestamptz;
  v_sin_datos integer;
  v_sin_stock integer;
  v_solicitudes integer;
  v_pagos_trabados integer;
  v_recargas_trabadas integer;
  v_bloqueos integer;
  v_refs integer;
  v_pagos_cero integer;
begin
  perform admin_revisar();

  select max(visto) into v_catalogo from centralone_catalogo;
  select max(actualizado) into v_webhook from centralone_eventos;
  select count(*) into v_sin_datos
    from precios p
    left join centralone_catalogo c on c.producto = p.producto
   where p.activo and p.precio_manual is null
     and (p.producto is null or c.producto is null or c.costo_usd is null or v_tasa is null or v_ganancia is null);
  select count(*) into v_sin_stock
    from precios p
    join centralone_catalogo c on c.producto = p.producto
   where p.activo and p.precio_manual is null and not c.en_stock;
  select count(*) into v_solicitudes from pagos_solicitudes
   where estado = 'pendiente' and creado < now() - interval '15 minutes';
  select count(*) into v_pagos_trabados from pagos
   where estado = 'en_proceso' and tomado < now() - interval '15 minutes';
  select count(*) into v_recargas_trabadas from recargas
   where estado = 'en_proceso' and actualizado < now() - interval '30 minutes';
  select count(*) into v_bloqueos from limites where bloqueado_hasta > now();
  select count(distinct ultimos5) into v_refs from pagos_intentos where creado > now() - interval '10 minutes';
  select count(*) into v_pagos_cero from pagos where monto <= 0 and recibido > now() - interval '30 days';

  return jsonb_build_object(
    'revisado', now(),
    'catalogoVisto', v_catalogo,
    'ultimoWebhook', v_webhook,
    'sinDatosPrecio', v_sin_datos,
    'sinStock', v_sin_stock,
    'solicitudesAtrasadas', v_solicitudes,
    'pagosTrabados', v_pagos_trabados,
    'recargasTrabadas', v_recargas_trabadas,
    'bloqueosActivos', v_bloqueos,
    'referenciasDistintas10m', v_refs,
    'pagosMontoCero', v_pagos_cero,
    'politicaPenalizacion', '8 fallos por jugador o 15 por IP en 30 min: bloqueo temporal de 60 min. Referencias repetidas/en proceso que no encuentran un pago cuentan como fallo; pedidos legítimos en proceso, pagos insuficientes y fallos técnicos no se penalizan.',
    'checks', jsonb_build_array(
      jsonb_build_object('clave', 'catalogo', 'estado',
        case when v_catalogo is null then 'error' when v_catalogo < now() - interval '45 minutes' then 'aviso' else 'ok' end,
        'titulo', 'Catálogo de precios',
        'detalle', case when v_catalogo is null then 'Aún no hay catálogo de Central One guardado.'
          when v_catalogo < now() - interval '45 minutes' then 'La última actualización del catálogo supera 45 minutos.'
          else 'Actualización reciente: ' || to_char(v_catalogo at time zone 'America/Caracas', 'DD/MM HH24:MI') end),
      jsonb_build_object('clave', 'precios', 'estado', case when v_sin_datos > 0 then 'error' else 'ok' end,
        'titulo', 'Paquetes activos con precio', 'detalle',
        case when v_sin_datos > 0 then format('%s paquete(s) no tienen costo/tasa/ganancia suficientes para calcular precio.', v_sin_datos)
          else 'Los paquetes calculados tienen los datos necesarios.' end),
      jsonb_build_object('clave', 'stock', 'estado', case when v_sin_stock > 0 then 'aviso' else 'ok' end,
        'titulo', 'Stock de Central One', 'detalle',
        case when v_sin_stock > 0 then format('%s paquete(s) activos aparecen sin stock.', v_sin_stock)
          else 'No hay paquetes activos marcados sin stock.' end),
      jsonb_build_object('clave', 'webhook', 'estado', case when v_webhook is null then 'info' else 'ok' end,
        'titulo', 'Último webhook secuenciado', 'detalle',
        case when v_webhook is null then 'Aún no hay eventos registrados.'
          else 'Último evento recibido: ' || to_char(v_webhook at time zone 'America/Caracas', 'DD/MM HH24:MI') end),
      jsonb_build_object('clave', 'solicitudes', 'estado', case when v_solicitudes > 0 then 'aviso' else 'ok' end,
        'titulo', 'Pagos por revisar', 'detalle', format('%s solicitud(es) llevan más de 15 minutos.', v_solicitudes)),
      jsonb_build_object('clave', 'en_proceso', 'estado', case when v_pagos_trabados + v_recargas_trabadas > 0 then 'aviso' else 'ok' end,
        'titulo', 'Operaciones en proceso', 'detalle',
        format('%s pago(s) llevan más de 15 min y %s recarga(s) más de 30 min.', v_pagos_trabados, v_recargas_trabadas)),
      jsonb_build_object('clave', 'bloqueos', 'estado', case when v_bloqueos > 0 then 'info' else 'ok' end,
        'titulo', 'Protección contra intentos repetidos', 'detalle',
        format('%s bloqueo(s) temporales activos en el sistema. Para referencias: 8 fallos/jugador o 15/IP en 30 min activan 60 min de pausa.', v_bloqueos)),
      jsonb_build_object('clave', 'referencias', 'estado', case when v_refs >= 20 then 'aviso' else 'ok' end,
        'titulo', 'Referencias desconocidas recientes', 'detalle',
        format('%s referencia(s) distintas en los últimos 10 min; la alarma salta desde 20.', v_refs)),
      jsonb_build_object('clave', 'pagos_cero', 'estado', case when v_pagos_cero > 0 then 'error' else 'ok' end,
        'titulo', 'Pagos con monto cero', 'detalle',
        format('%s pago(s) se guardaron con monto cero en los últimos 30 días. Revisa el texto original antes de aprobarlos.', v_pagos_cero))
    )
  );
end;
$$;
revoke execute on function public.admin_operaciones_salud() from public, anon;
grant execute on function public.admin_operaciones_salud() to authenticated, service_role;

-- Conciliación de solo lectura para el periodo. Los hallazgos nunca modifican datos.
create or replace function public.admin_conciliacion(p_dias integer default 1)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dias integer := least(greatest(coalesce(p_dias, 1), 1), 30);
  v_desde timestamptz;
  v_resumen jsonb;
  v_hallazgos jsonb;
begin
  perform admin_revisar();
  v_desde := case when v_dias = 1
    then date_trunc('day', now() at time zone 'America/Caracas') at time zone 'America/Caracas'
    else now() - make_interval(days => v_dias) end;

  select jsonb_build_object(
    'pedidos', count(*),
    'entregadas', count(*) filter (where estado = 'completado'),
    'problemaRevision', count(*) filter (where estado in ('problema', 'en_revision')),
    'enProceso', count(*) filter (where estado = 'en_proceso'),
    'ventasBs', coalesce(sum(precio) filter (where estado = 'completado'), 0),
    'ventasConCodigo', count(*) filter (where estado = 'completado' and codigo_descuento is not null),
    'comisionUsdRegistrada', coalesce(sum(comision_usd) filter (where estado = 'completado'), 0),
    'pagosRecibidos', (select count(*) from pagos where recibido >= v_desde),
    'montoPagosBs', (select coalesce(sum(monto), 0) from pagos where recibido >= v_desde),
    'pagosMontoCero', (select count(*) from pagos where monto <= 0 and recibido >= v_desde),
    'solicitudesPendientes', (select count(*) from pagos_solicitudes where estado = 'pendiente' and creado >= v_desde),
    'comisionesPendientesUsd', (select coalesce(sum(k.pendiente_usd
      + case when codigos_tasa() > 0 then k.por_convertir_bs / codigos_tasa() else 0 end), 0)
      from codigos k where k.creador is not null),
    'comisionesPagadasUsd', (select coalesce(sum(monto_usd), 0) from codigos_pagos)
  ) into v_resumen
  from recargas where creado >= v_desde;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.creado desc), '[]'::jsonb)
    into v_hallazgos
    from (
      select h.* from (
        select r.creado, 'error'::text as nivel, 'comision_no_entregada'::text as tipo,
               'Comisión asociada a un pedido no entregado'::text as titulo,
               format('%s · %s · pedido %s · código %s · comisión %s USD',
                 r.juego, r.paquete, r.id_pedido, r.codigo_descuento, coalesce(r.comision_usd, 0)) as detalle
          from recargas r
         where r.creado >= v_desde and r.codigo_contado and r.estado is distinct from 'completado'
        union all
        select r.creado, 'aviso', 'venta_entregada_sin_contar',
               'Recarga entregada con código no contabilizada',
               format('%s · %s · pedido %s · código %s', r.juego, r.paquete, r.id_pedido, r.codigo_descuento)
          from recargas r
         where r.creado >= v_desde and r.estado = 'completado'
           and r.codigo_descuento is not null and not r.codigo_contado
        union all
        select p.recibido, 'error', 'pago_monto_cero',
               'Pago recibido con monto cero',
               format('Referencia terminada en …%s · origen %s. Revisa el texto original de MacroDroid antes de usarlo.', right(p.referencia, 6), p.origen)
          from pagos p
         where p.monto <= 0 and p.recibido >= v_desde
        union all
        select p.usado, 'error', 'pago_sin_recarga',
               'Pago usado sin pedido registrado',
               format('Pago terminado en …%s · pedido %s', right(p.referencia, 6), p.id_pedido)
          from pagos p
         where p.estado = 'usado' and p.id_pedido is not null
           and p.usado >= v_desde and p.usado < now() - interval '10 minutes'
           and not exists (select 1 from recargas r where r.id_pedido = p.id_pedido or r.id_pedido like p.id_pedido || '%')
        union all
        select p.tomado, 'aviso', 'pago_en_proceso',
               'Pago trabado en proceso',
               format('Pago terminado en …%s · pedido %s · juego %s', right(p.referencia, 6), p.id_pedido, coalesce(p.juego, '—'))
          from pagos p
         where p.estado = 'en_proceso' and p.tomado >= v_desde and p.tomado < now() - interval '15 minutes'
        union all
        select s.creado, 'aviso', 'solicitud_pendiente',
               'Cliente esperando aprobación de pago',
               format('Solicitud …%s · %s · pedido %s', s.ultimos5, coalesce(s.paquete, s.juego), coalesce(s.id_pedido, '—'))
          from pagos_solicitudes s
         where s.estado = 'pendiente' and s.creado >= v_desde and s.creado < now() - interval '15 minutes'
        union all
        select max(r.creado), 'aviso', 'riesgo_creador',
               'Patrón de pagos rechazados con código de creador',
               format('Código %s: %s pagos rechazados de %s clientes en 7 días; revisa antes de pausar o pagar.',
                 r.codigo_descuento, count(*), count(distinct coalesce(r.usuario::text, r.id_jugador, r.id_pedido)))
          from recargas r
          join codigos c on c.codigo = r.codigo_descuento and c.creador is not null
         where r.estado = 'problema' and r.motivo_fallo = 'pago_rechazado'
           and r.creado >= greatest(v_desde, now() - interval '7 days')
         group by r.codigo_descuento
        having count(*) >= 3 and count(distinct coalesce(r.usuario::text, r.id_jugador, r.id_pedido)) >= 2
      ) h
      order by h.creado desc
      limit 100
    ) x;

  return jsonb_build_object('desde', v_desde, 'dias', v_dias, 'resumen', v_resumen, 'hallazgos', v_hallazgos);
end;
$$;
revoke execute on function public.admin_conciliacion(integer) from public, anon;
grant execute on function public.admin_conciliacion(integer) to authenticated, service_role;

-- Últimos eventos administrativos o de sistema; respuestas limitadas y protegidas por admin_revisar().
create or replace function public.admin_operaciones_auditoria(p_limite integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'creado', x.creado, 'actor',
      coalesce(u.email, case when x.rol = 'service_role' then 'Sistema (Vercel)' else coalesce(x.actor::text, x.rol) end),
      'entidad', x.entidad, 'entidadId', x.entidad_id, 'accion', x.accion, 'detalle', x.detalle
    ) order by x.id desc), '[]'::jsonb)
      from (
        select * from admin_auditoria order by id desc limit least(greatest(coalesce(p_limite, 50), 1), 100)
      ) x
      left join auth.users u on u.id = x.actor
  );
end;
$$;
revoke execute on function public.admin_operaciones_auditoria(integer) from public, anon;
grant execute on function public.admin_operaciones_auditoria(integer) to authenticated, service_role;

-- Errores técnicos agrupados: el servidor manda solo mensajes ya redactados y nunca datos del pedido.
create table if not exists public.errores_runtime (
  fingerprint  text primary key check (fingerprint ~ '^[a-f0-9]{32}$'),
  endpoint     text not null,
  fase         text not null,
  categoria    text not null check (categoria in ('supabase', 'apps_script', 'centralone', 'gemini', 'webhook', 'recarga', 'proveedor', 'config', 'interna')),
  codigo_http  smallint check (codigo_http is null or codigo_http between 0 and 599),
  mensaje      text not null check (length(mensaje) <= 400),
  ocurrencias  integer not null default 1 check (ocurrencias > 0),
  primera      timestamptz not null default now(),
  ultima       timestamptz not null default now(),
  version      text,
  sugerencia   text not null,
  estado       text not null default 'abierto' check (estado in ('abierto', 'revisando', 'resuelto')),
  nota_admin   text check (nota_admin is null or length(nota_admin) <= 500),
  revisado     timestamptz,
  revisado_por uuid
);
create index if not exists errores_runtime_orden on public.errores_runtime (estado, ultima desc);
alter table public.errores_runtime enable row level security;
revoke all on public.errores_runtime from public, anon, authenticated;

-- Solo Vercel puede anotar; la llave de servicio nunca llega al navegador.
create or replace function public.registrar_error_runtime(p_evento jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_endpoint text;
  v_fase text;
  v_categoria text;
  v_codigo integer;
  v_mensaje text;
  v_version text;
  v_fingerprint text;
  v_sugerencia text;
begin
  if jsonb_typeof(p_evento) <> 'object' then return null; end if;
  v_endpoint := left(regexp_replace(coalesce(p_evento->>'endpoint', 'api/desconocida'), '[^A-Za-z0-9_./-]', '_', 'g'), 80);
  v_fase := left(regexp_replace(coalesce(p_evento->>'fase', 'general'), '[[:cntrl:]]', ' ', 'g'), 100);
  v_categoria := coalesce(p_evento->>'categoria', 'interna');
  if v_categoria not in ('supabase', 'apps_script', 'centralone', 'gemini', 'webhook', 'recarga', 'proveedor', 'config', 'interna') then
    v_categoria := 'interna';
  end if;
  begin v_codigo := nullif(p_evento->>'codigoHttp', '')::integer; exception when others then v_codigo := null; end;
  if v_codigo is not null and (v_codigo < 0 or v_codigo > 599) then v_codigo := null; end if;
  v_mensaje := left(regexp_replace(coalesce(p_evento->>'mensaje', 'Error sin detalle'), '[[:cntrl:]]', ' ', 'g'), 400);
  v_mensaje := regexp_replace(v_mensaje, '(?i)(bearer[[:space:]]+)[^[:space:]]+', '\1[secreto]', 'g');
  v_mensaje := left(regexp_replace(v_mensaje, '\m[0-9]{5,30}\M', '[número]', 'g'), 400);
  v_version := left(regexp_replace(coalesce(p_evento->>'version', 'desconocida'), '[^A-Za-z0-9._-]', '_', 'g'), 80);
  v_fingerprint := md5(concat_ws('|', v_endpoint, v_fase, v_categoria, coalesce(v_codigo::text, ''), v_mensaje));

  v_sugerencia := case
    when v_categoria = 'supabase' then 'Confirma que SUPABASE_URL y SUPABASE_SECRET_KEY sean del mismo proyecto; revisa permiso/RPC y estado del servicio.'
    when v_categoria = 'apps_script' then 'Revisa URL /exec, TOKEN_VERCEL y permisos del script. No repitas una operación de compra si su resultado es incierto.'
    when v_categoria = 'centralone' then 'Revisa saldo, permisos de la llave y el pedido en Central One. Verifica primero el estado antes de reintentar.'
    when v_categoria = 'gemini' then 'Revisa cuota, disponibilidad y GEMINI_MODEL; el chat debe conservar su respuesta de respaldo.'
    when v_categoria = 'webhook' then 'Comprueba secreto, secuencia y respuesta del webhook. No hagas una compra manual hasta verificar el pedido.'
    when v_categoria = 'config' then 'Comprueba las variables de entorno y vuelve a desplegar si cambiaste alguna.'
    when v_categoria = 'recarga' and v_fase ilike '%cierre%' then 'El pago pudo quedar usado. Revisa el pedido y su estado antes de repetir o entregar.'
    when v_categoria = 'recarga' then 'Abre Revisión y confirma el estado real del pago/proveedor antes de actuar.'
    else 'Abre los Logs de Vercel en la misma hora y fase; corrige la causa y confirma que no afecte un pago en curso.'
  end;

  insert into public.errores_runtime
    (fingerprint, endpoint, fase, categoria, codigo_http, mensaje, ocurrencias, version, sugerencia)
  values
    (v_fingerprint, v_endpoint, v_fase, v_categoria, v_codigo, v_mensaje, 1, v_version, v_sugerencia)
  on conflict (fingerprint) do update set
    endpoint = excluded.endpoint,
    fase = excluded.fase,
    categoria = excluded.categoria,
    codigo_http = excluded.codigo_http,
    mensaje = excluded.mensaje,
    ocurrencias = errores_runtime.ocurrencias + 1,
    ultima = now(),
    version = excluded.version,
    sugerencia = excluded.sugerencia,
    estado = case when errores_runtime.estado <> 'abierto' then 'abierto' else errores_runtime.estado end,
    nota_admin = case when errores_runtime.estado <> 'abierto' then null else errores_runtime.nota_admin end,
    revisado = case when errores_runtime.estado <> 'abierto' then null else errores_runtime.revisado end,
    revisado_por = case when errores_runtime.estado <> 'abierto' then null else errores_runtime.revisado_por end;
  return v_fingerprint;
end;
$$;
revoke execute on function public.registrar_error_runtime(jsonb) from public, anon, authenticated;
grant execute on function public.registrar_error_runtime(jsonb) to service_role;

create or replace function public.admin_errores_runtime(p_estado text default 'abierto', p_limite integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform admin_revisar();
  if coalesce(p_estado, '') not in ('abierto', 'revisando', 'resuelto', 'todos') then
    raise exception 'Filtro de errores no válido.' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.ultima desc), '[]'::jsonb)
      from (
        select fingerprint, endpoint, fase, categoria, codigo_http, mensaje, ocurrencias,
               primera, ultima, version, sugerencia, estado, nota_admin, revisado, revisado_por
          from errores_runtime
         where p_estado = 'todos' or estado = p_estado
         order by case estado when 'abierto' then 0 when 'revisando' then 1 else 2 end, ultima desc
         limit least(greatest(coalesce(p_limite, 50), 1), 100)
      ) x
  );
end;
$$;
revoke execute on function public.admin_errores_runtime(text, integer) from public, anon;
grant execute on function public.admin_errores_runtime(text, integer) to authenticated, service_role;

create or replace function public.admin_error_runtime_resolver(p_fingerprint text, p_accion text, p_nota text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nota text := nullif(trim(coalesce(p_nota, '')), '');
begin
  perform admin_revisar();
  if coalesce(p_fingerprint, '') !~ '^[a-f0-9]{32}$' or coalesce(p_accion, '') not in ('revisando', 'resuelto', 'reabrir') then
    raise exception 'Acción o error inválido.' using errcode = '22023';
  end if;
  if v_nota is not null and length(v_nota) > 500 then
    raise exception 'La nota es muy larga (máximo 500).' using errcode = '22023';
  end if;
  update errores_runtime
     set estado = case when p_accion = 'reabrir' then 'abierto' else p_accion end,
         nota_admin = coalesce(v_nota, nota_admin),
         revisado = now(),
         revisado_por = auth.uid()
   where fingerprint = p_fingerprint;
  if not found then return false; end if;
  insert into admin_auditoria (actor, rol, entidad, entidad_id, accion, detalle)
  values (auth.uid(), coalesce(auth.role(), 'admin'), 'errores_runtime', p_fingerprint,
          'cambio_estado_error', jsonb_build_object('estado', case when p_accion = 'reabrir' then 'abierto' else p_accion end));
  return true;
end;
$$;
revoke execute on function public.admin_error_runtime_resolver(text, text, text) from public, anon;
grant execute on function public.admin_error_runtime_resolver(text, text, text) to authenticated, service_role;
