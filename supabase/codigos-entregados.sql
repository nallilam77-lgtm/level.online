-- =====================================================================
-- LEVEL UP · PANEL → CÓDIGOS: QUÉ CÓDIGO SE ENTREGÓ (O FALTA) EN CADA PEDIDO (2026-12-11)
--
-- Cómo instalarlo: Supabase → SQL Editor → New query → pega TODO este archivo → Run. Se puede volver a correr.
-- Necesita supabase/levelup.sql (recargas), supabase/pagos.sql (pagos) y admin_revisar (supabase/tienda.sql).
--
-- admin.html → Día a día → "Códigos": TODOS los pedidos de tiendas que entregan código
-- (Roblox, Gift Cards, TikTok y los códigos de PUBG Mobile / Honor of Kings) con el código completo,
-- la referencia COMPLETA del pago que se usó (tabla pagos) y los últimos dígitos que escribió el cliente.
-- Sirve para saber qué código le toca a cada reclamo ("pagué y no me dio el código").
-- Incluye los pedidos de tiendas SIEMPRE de código (giftcards, tiktok) aunque no tengan código guardado:
-- esos son los que hay que recuperar con "🔎 Buscar código" (api/_lib/codigo-buscar.js).
-- =====================================================================

create or replace function public.admin_codigos_entregados(p_buscar text default null, p_juego text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_buscar text := nullif(lower(btrim(coalesce(p_buscar, ''))), '');
  v_juego  text := nullif(lower(btrim(coalesce(p_juego, ''))), '');
begin
  perform admin_revisar();
  if v_buscar is not null and length(v_buscar) > 60 then
    raise exception 'busqueda muy larga' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(x order by x.creado desc), '[]'::jsonb) from (
      select r.id_pedido, r.juego, r.paquete, r.codigo, r.estado, r.precio,
             r.referencia,                      -- últimos dígitos que escribió el cliente
             r.cuenta, r.id_jugador, r.nota_admin, r.motivo_fallo, r.creado, r.actualizado,
             -- referencia COMPLETA del pago (o de los pagos) que tomó este pedido
             (select string_agg(p.referencia, ' + ' order by p.recibido)
                from pagos p
               where p.id_pedido = r.id_pedido) as referencias_pago,
             (select lower(u.email) from auth.users u where u.id = r.usuario) as correo,
             (select pf.telefono from perfiles pf where pf.usuario = r.usuario limit 1) as whatsapp
        from recargas r
       where (
               r.codigo is not null
               -- Tiendas que SIEMPRE entregan código: se listan también sin él (hay que recuperarlo).
               -- Roblox de inventario viejo no: esos códigos viven en roblox_codigos (pestaña Roblox).
            or (r.juego in ('giftcards', 'tiktok')
                and r.estado in ('pendiente', 'en_proceso', 'completado', 'en_revision', 'problema'))
             )
         and (v_juego is null or r.juego = v_juego)
         and (v_buscar is null
              or lower(coalesce(r.codigo, '')) like '%' || v_buscar || '%'
              or lower(coalesce(r.id_pedido, '')) like '%' || v_buscar || '%'
              or lower(coalesce(r.paquete, '')) like '%' || v_buscar || '%'
              or lower(coalesce(r.cuenta, '')) like '%' || v_buscar || '%'
              or lower(coalesce(r.id_jugador, '')) like '%' || v_buscar || '%'
              or coalesce(r.referencia, '') like '%' || v_buscar || '%'
              or exists (select 1 from pagos p
                          where p.id_pedido = r.id_pedido
                            and p.referencia like '%' || v_buscar || '%')
              or exists (select 1 from auth.users u
                          where u.id = r.usuario
                            and lower(u.email) like '%' || v_buscar || '%'))
       order by r.creado desc
       limit 300
    ) x
  );
end;
$$;
revoke execute on function public.admin_codigos_entregados(text, text) from public, anon;
grant execute on function public.admin_codigos_entregados(text, text) to authenticated, service_role;
