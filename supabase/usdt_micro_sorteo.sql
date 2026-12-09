-- LEVEL UP · USDT con micro-céntimos únicos + eventos con cuenta (2026-12-09). Aditivo e idempotente.
-- Binance Pay muestra hasta 6 decimales; el monto único = precio redondeado + sufijo micro (1..9999)/1e6,
-- único entre pedidos pendientes → dos órdenes nunca comparten monto. Los eventos requieren cuenta.

begin;

-- 6 decimales para guardar el monto USDT exacto (los VES siguen con 2).
alter table public.pagos alter column monto type numeric(14,6);
alter table public.binance_intentos alter column monto_usdt type numeric(14,6);

-- Reserva con micro-sufijo: base = round(precio,2); prueba base + k/1e6 (k=1..9999).
create or replace function public.binance_reservar(
  p_usuario uuid, p_juego text, p_paquete text, p_id_jugador text, p_zona text, p_base numeric
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_base numeric;
  v_monto numeric;
  v_id text;
begin
  if p_usuario is null or p_base is null or p_base <= 0 then
    return jsonb_build_object('status','error','message','Datos invalidos.');
  end if;
  v_base := round(p_base, 2);
  v_id := gen_random_uuid()::text;
  for k in 1 .. 9999 loop
    v_monto := v_base + (k / 1000000.0);
    begin
      insert into binance_intentos (id_pedido, usuario, juego, paquete, id_jugador, zona, precio_bs, monto_usdt)
      values (v_id, p_usuario, p_juego, p_paquete, p_id_jugador, nullif(p_zona,''), v_base, v_monto);
      return jsonb_build_object('status','success','id_pedido',v_id,'monto_usdt',v_monto,
        'vence', (now() + interval '15 minutes'));
    exception when unique_violation then
      continue;
    end;
  end loop;
  return jsonb_build_object('status','error','message','No hay un monto libre ahora: intenta en un minuto.');
end;
$$;
revoke execute on function public.binance_reservar(uuid,text,text,text,text,numeric) from public, anon, authenticated;
grant execute on function public.binance_reservar(uuid,text,text,text,text,numeric) to service_role;

-- Eventos: la participación queda ligada a la cuenta del participante.
alter table public.sorteo_videos add column if not exists usuario uuid references auth.users (id) on delete set null;

drop function if exists public.sorteo_participar(text,text);
create or replace function public.sorteo_participar(p_enlace text, p_contacto text, p_usuario uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_url text; v_red text;
begin
  if p_usuario is null then
    return jsonb_build_object('status','error','message','Entra con tu cuenta para participar.');
  end if;
  v_url := trim(coalesce(p_enlace, ''));
  if v_url !~ '^https?://[^ ]+\.[^ ]+' then
    return jsonb_build_object('status','error','message','Pega un enlace valido que empiece por http:// o https://');
  end if;
  if length(v_url) > 500 then return jsonb_build_object('status','error','message','El enlace es demasiado largo.'); end if;
  v_red := case
    when v_url ~* 'tiktok\.com' then 'tiktok'
    when v_url ~* 'instagram\.com' then 'instagram'
    when v_url ~* '(youtube\.com|youtu\.be)' then 'youtube'
    when v_url ~* '(facebook\.com|fb\.watch)' then 'facebook'
    when v_url ~* '(twitter\.com|x\.com)' then 'x'
    else 'otro' end;
  begin
    insert into sorteo_videos (enlace, red, contacto, usuario)
    values (v_url, v_red, nullif(trim(coalesce(p_contacto,'')), ''), p_usuario);
  exception when unique_violation then
    return jsonb_build_object('status','error','message','Ese video ya esta participando. Suerte!');
  end;
  return jsonb_build_object('status','success','red',v_red);
end;
$$;
revoke execute on function public.sorteo_participar(text,text,uuid) from public;
grant execute on function public.sorteo_participar(text,text,uuid) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
