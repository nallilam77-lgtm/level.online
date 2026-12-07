-- GIFT CARDS: secciones de la página (Google Play, PlayStation...) y sección automática por el nombre.
-- Correr UNA vez en Supabase (SQL Editor). Es seguro repetirlo: no cambia títulos que ya existan.
-- Requiere supabase/secciones.sql (tabla precios_secciones y precios.seccion).

insert into public.precios_secciones (juego, clave, titulo, orden) values
  ('giftcards', 'steam', 'Steam Wallet', 1),
  ('giftcards', 'xbox', 'Xbox Gift Card', 2),
  ('giftcards', 'gamepass', 'Xbox Game Pass', 3),
  ('giftcards', 'itunes', 'App Store & iTunes', 4),
  ('giftcards', 'googleplay', 'Google Play', 5),
  ('giftcards', 'playstation', 'PlayStation', 6),
  ('giftcards', 'disney', 'Disney', 7),
  ('giftcards', 'otros', 'Otras tarjetas', 8)
on conflict (juego, clave) do nothing;

-- Free Fire: igual que antes. Gift Cards: por la marca que aparece en el nombre del paquete.
create or replace function public.precios_seccion_auto(p_juego text, p_paquete text)
returns text
language sql
immutable
set search_path = public
as $$
  select case when p_juego = 'giftcards' then
                (case when p_paquete ~* 'game\s*pass' then 'gamepass'
                      when p_paquete ~* 'google' then 'googleplay'
                      when p_paquete ~* 'playstation|\mps\s?[0-9]|\mps\s?(plus|store|now)' then 'playstation'
                      when p_paquete ~* 'steam' then 'steam'
                      when p_paquete ~* 'xbox' then 'xbox'
                      when p_paquete ~* 'itunes|app\s*store' then 'itunes'
                      when p_paquete ~* 'disney' then 'disney'
                      else 'otros' end)
              when p_juego <> 'freefire' then null
              when p_paquete ~* '\mevo\M' then 'evo'
              when regexp_replace(lower(p_paquete), 'free\s*fire|latam|diamantes?|diamonds?', '', 'g') ~ '[a-zñáéíóú]' then 'pases'
              else 'diamantes' end
$$;
