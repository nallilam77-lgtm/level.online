# Macro Binance → Level Up (copiar y pegar)

La clave es la misma de tu macro de Pago Móvil (`MACRODROID_CLAVE_VERCEL`).
Binance Pay muestra hasta 6 decimales → los montos únicos de la tienda llevan micro-céntimos
(ej. `0.680001`) para que dos órdenes del mismo precio nunca coincidan.

---

## 1. Disparador

**Notificación recibida** → App: **Binance** → Texto contiene: `USDT de`

## 2. Variables (opcional)

Si ya tienes variables `monto` y `fecha` sacadas por regex de `{not_text}`, úsalas.
**Si no, no hace falta crear ninguna:** el servidor acepta el texto completo de la notificación
en el campo `texto` y él mismo saca el monto (`… USDT`) y la fecha. Eso evita el error
`Referencia vacía o inválida` con `[v=referencia]` / `[v=monto]` sin sustituir (variables no definidas).

| Variable (opcional) | Patrón | Grupo |
|---|---|---|
| `monto` | `de ([0-9][0-9.,]*) USDT` | 1 |
| `fecha` | `el (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})` | 1 |

## 3. Acción: HTTP Request (POST)

URL:
```
https://www.levelupstore.online/api/juego?accion=pago_recibido
```
Content-Type: `application/json`

Cuerpo SIMPLE (recomendado, pega esto y cambia solo LA_CLAVE):
```json
{"clave":"LA_CLAVE","origen":"binance_usdt","texto":"{not_text}","telefono":"BINANCE"}
```

Cuerpo con variables (solo si ya las definiste en el paso 2):
```json
{"clave":"LA_CLAVE","origen":"binance_usdt","fecha":"[v=fecha]","monto":"[v=monto]","telefono":"BINANCE"}
```
Timeout 20 s · Guardar respuesta en variable `resp`.

## 4. Reintento

Si `resp` NO contiene `success` → esperar 10 s → repetir el POST (máx. 3 veces).
Es seguro: el servidor frena los duplicados solo.

## 5. Probar

1. Mándate 1.05 USDT desde otra cuenta Binance.
2. Panel → Pagos recibidos: debe salir la fila con 1.05 y la referencia de 14 dígitos.
3. Si no dispara: activa la vista previa completa de las notificaciones de Binance y quita la optimización de batería a MacroDroid y Binance.

---

La tienda tiene el checkout USDT en `/usdt.html` (catálogo de juegos → página del juego con precios en
USDT, categorías, códigos de descuento, monto único con micro-céntimos y auto-acreditación al llegar el
pago). `/binance.html` queda como checkout genérico equivalente. El interruptor público es
`configuracion.usdt_activo` (Panel → Ajustes → Binance): en false los clientes no ven ni pueden usar USDT.
Configura el Pay ID y la tasa en Panel → Ajustes → "Binance Pay (USDT)".
Diseño y reglas de seguridad: `supabase/binance_usdt.sql` + `supabase/usdt_micro_sorteo.sql` + `api/_lib/binance.js`.
