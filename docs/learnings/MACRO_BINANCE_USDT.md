# Macro Binance → Level Up (copiar y pegar)

La clave es la misma de tu macro de Pago Móvil (`MACRODROID_CLAVE_VERCEL`).
Ojo: Binance solo muestra 2 decimales → los montos únicos de la tienda serán tipo `12.37`, no `12.37001`.

---

## 1. Disparador

**Notificación recibida** → App: **Binance** → Texto contiene: `USDT de`

## 2. Variables (acción "Establecer variable" → Expresión regular)

Texto de entrada en todas: `{not_text}` (la primera variable `texto` guarda ese valor directo).

| Variable | Patrón | Grupo |
|---|---|---|
| `monto` | `de ([0-9][0-9.,]*) USDT` | 1 |
| `fecha` | `el (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})` | 1 |

No hace falta limpiar la referencia: el servidor la saca de `fecha`. Y si `monto` llega con
"USDT" pegado (ej. `1.05 USDT`), el servidor lo limpia solo.

## 3. Acción: HTTP Request (POST)

URL:
```
https://www.levelupstore.online/api/juego?accion=pago_recibido
```
Content-Type: `application/json`

Cuerpo (pega esto y cambia solo LA_CLAVE):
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

La tienda ya tiene la fase 2: checkout en `/binance.html` (botón "Pagar con Binance" en Free Fire,
Blood Strike y Mobile Legends), monto único con céntimos y auto-acreditación al llegar el pago.
Configura el Pay ID y la tasa en Panel → Ajustes → "Binance Pay (USDT)".
Diseño y reglas de seguridad: `supabase/binance_usdt.sql` + `api/_lib/binance.js`.
