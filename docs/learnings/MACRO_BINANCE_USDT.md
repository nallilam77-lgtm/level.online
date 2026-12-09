# Pago con Binance Pay (USDT) por monto único + MacroDroid

Estado: **diseño aprobado para construir · la macro se puede montar YA · la parte de la tienda (fase 2) aún NO está implementada**.
Fecha: 2026-12-09. Relacionado: `api/_lib/pagos.js` (`pago_recibido`), `api/_lib/motor-pagos.js`, `supabase/pagos.sql`.

---

## 1. La idea y el ajuste obligatorio

Idea original: el paquete cuesta 1,23 → se le dice al cliente "paga 1,22001" → MacroDroid toma solo el
monto de la notificación de Binance → al tocar "Ya pagué" se revisa 3 veces en 10 minutos y si llega un
pago con ese monto EXACTO, se hace la recarga.

**El ajuste**: la notificación de Binance solo muestra **2 decimales** (ver capturas reales:
"15 USDT" y "1088.86 USDT"). Un sufijo de 5 decimales (1,22001) se redondea y dos pedidos distintos
podrían terminar con el mismo monto visible → doble entrega. Por eso la unicidad se logra con
**céntimos (2 decimales) reservados**:

- El precio del paquete se convierte a USDT con la tasa del panel (ej. 12.34 USDT).
- El servidor le **reserva un monto único** dentro de `[precio, precio + 0.99]` cambiando los
  céntimos: 12.34 → 12.37 (único entre TODOS los pedidos Binance activos en ese momento).
- Si los 100 céntimos de ese rango estuvieran ocupados (prácticamente imposible), se usa el
  siguiente entero (13.xx) o se ofrece Pago Móvil.
- Para montos pequeños (< 5 USDT) el recargo de hasta 0.99 puede ser grande en %: el servidor
  elige el cénimo MÁS CERCANO al precio real libre (12.34 → 12.35 si está libre) y nunca cobra
  de menos. El cliente siempre ve el monto final ANTES de pagar y ese es el que se valida.
- El monto reservado **vence a los 15 minutos** si no se pagó; los céntimos vuelven al pool.
  Un pedido vencido NO se puede auto-acreditar: va a revisión del administrador.

Reglas de dinero (las mismas de la tienda, sin excepciones):

1. **Match EXACTO** al céntimo. Sin márgenes de ±1 (eso es solo para Bs/Pago Móvil).
2. El pago debe haber llegado **después** de crear el pedido y dentro de su ventana.
3. **Un solo pedido pendiente** puede tener ese monto exacto (la reserva lo garantiza). Si por
   cualquier razón hay dos, NO se auto-acredita: revisión manual.
4. El claim es el mismo atómico de siempre: `pagos_tomar` (`FOR UPDATE SKIP LOCKED`) con el
   `idPedido` del pedido → un pago no se puede gastar dos veces, ni aunque lleguen dos
   notificaciones repetidas o el cliente toque "Ya pagué" en dos pestañas.
5. Ante duda (falla del proveedor, timeout): el pago queda **usado** y el pedido en revisión.
   Nunca se libera.
6. La recarga la ejecuta `juego.recargar` con `idPedidoForzado` (camino de `chat-compras.js` /
   `repetirRecarga`), no código nuevo de cobro.

Riesgo conocido y aceptado: si un TERCERO deposita exactamente ese monto en la ventana, su
depósito acreditaría el pedido pendiente. El dinero sí entró a la cuenta (no hay pérdida para la
tienda), pero para reducirlo: auto-acreditar solo con 1 pedido pendiente + monto exacto + pago
posterior al pedido; el resto pasa por el panel. El nombre del remitente NO se usa para match
(la notificación lo corta con guiones: "Wa-netta").

## 2. Qué manda la macro (contrato)

Endpoint ACTUAL (ya existe, es el mismo de Pago Móvil):

```
POST https://www.levelupstore.online/api/juego?accion=pago_recibido
Content-Type: application/json

{
  "clave": "<MACRODROID_CLAVE_VERCEL>",          ← la MISMA clave de la macro de Pago Móvil (variable de Vercel)
  "origen": "binance_usdt",
  "referencia": "20261209010640",                ← fecha/hora UTC de la notificación, solo dígitos (14)
  "monto": "1088.86",                            ← SIEMPRE como TEXTO, tal cual lo muestra Binance
  "telefono": "BINANCE Wanetta Maker U3Is"       ← remitente (informativo; llega cortado, no se usa para match)
}
```

Por qué la referencia es la fecha/hora UTC: Binance no da número de referencia en la notificación.
La fecha/hora al segundo (`2026-12-09 01:06:40` → `20261209010640`) es única por pago, cumple la regla
`^\d{4,30}$` de la tabla `pagos` y **deduplica reintentos**: si la macro manda la misma notificación
dos veces, la base responde "duplicado" y no se guarda otro pago (igual que hoy con Pago Móvil).

Notas del estado actual (fase 1, solo registro):
- `origen: "binance_usdt"` hoy se guarda como `"otro"` (la lista de orígenes permitidos aún no lo
  incluye). Es inofensivo: el pago queda registrado en Panel → Pagos recibidos y se puede auditar.
  En la fase 2 se agrega el origen `binance_usdt` a la lista y a la columna `moneda`/`origen`.
- El parser de montos (`limpiarMontoVES`) ya entiende `1088.86` y `15`. **Nunca** mandar el monto
  como número JSON sin comillas si trae decimales: MacroDroid puede truncarlo (error #22 de
  COMMON_MISTAKES). Siempre texto.
- Dos pagos Binance en el MISMO segundo tendrían la misma referencia: el segundo se perdería como
  "duplicado". Extremadamente raro con un solo teléfono receptor; en fase 2 la referencia incluirá
  también los céntimos del monto para eliminar el caso.

## 3. La macro en MacroDroid, paso a paso

Requisitos del teléfono (los mismos que la macro de Pago Móvil):
- MacroDroid con acceso a notificaciones concedido y **sin optimización de batería** (Ajustes →
  Apps → MacroDroid → Batería → Sin restricciones). Igual para Binance.
- Notificaciones de Binance ACTIVADAS y con vista previa completa (que se lea el texto
  "Recibiste un pago de X USDT de … el …(UTC)", no solo "Has recibido un pago").
- Binance en español (los patrones de abajo son en español; al final está la variante en inglés).

### Macro: "Binance USDT → Level Up"

**Disparador (Trigger):**
- `Notificación recibida` → Aplicación: **Binance** → Texto de la notificación: **contiene** `USDT de`
  (así solo entran los avisos de pago recibido, no precios ni promociones).

**Variables locales (Acción "Establecer variable" → tipo "Expresión regular"):**

| Variable | Texto de entrada | Patrón (regex) | Grupo |
|---|---|---|---|
| `texto` | (magic text `{not_text}`) | — (valor directo) | — |
| `monto` | `[v=texto]` | `de ([0-9][0-9.,]*) USDT` | 1 |
| `fecha` | `[v=texto]` | `el (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})` | 1 |
| `remitente` | `[v=texto]` | `USDT de (.*?) el ` | 1 |

- `referencia`: acción "Establecer variable" → **Manipulación de texto / Reemplazar (regex)** sobre
  `[v=fecha]`: patrón `[^0-9]` reemplazar por vacío → quedan 14 dígitos (`20261209010640`).
  (Si tu versión no tiene reemplazo regex, usa 3 acciones "Reemplazar texto": `-`→vacío, `:`→vacío,
  ` `→vacío.)

**Restricciones (Constraints) de las acciones:**
- `[v=monto]` no está vacío · `[v=referencia]` tiene 14 dígitos (longitud = 14).
  Si la notificación llegó cortada, no se manda nada basura al servidor.

**Acciones:**
1. **HTTP Request** (POST):
   - URL: `https://www.levelupstore.online/api/juego?accion=pago_recibido`
   - Content-Type: `application/json`
   - Cuerpo (usar las variables con `[v=…]`):
     ```json
     {"clave":"AQUI_LA_CLAVE","origen":"binance_usdt","referencia":"[v=referencia]","monto":"[v=monto]","telefono":"BINANCE [v=remitente]"}
     ```
   - Timeout: 20 s · Guardar respuesta en variable `resp`.
2. **Si** `[v=resp]` **no contiene** `success` → Esperar 10 s → repetir el HTTP Request.
   Máximo 3 intentos (bloque "Repetir 3 veces" con condición de salida `resp contiene success`).
   Es seguro reintentar: la referencia única deduplica (regla #1 de COMMON_MISTAKES: solo se
   reintenta lo idempotente; aquí el servidor frena el duplicado).
3. (Opcional, para depurar) Notificación/toast local: `Binance [v=monto] → [v=resp]`.

**Probar la macro (antes de conectar la tienda):**
1. Desde otra cuenta Binance, mándate a tu Pay ID un pago de prueba de `1.05 USDT`.
2. Panel → Pagos recibidos: debe aparecer la fila con monto 1.05, referencia = fecha/hora UTC en
   dígitos y remitente "BINANCE …". (Hoy saldrá con origen "otro": normal, fase 1.)
3. Reenvía la misma notificación (acción "Probar acciones" de MacroDroid): debe responder
   `duplicado` y NO crear otra fila.
4. Prueba con un monto entero (`2 USDT`) y con miles (`1088.86`): el monto guardado debe cuadrar
   al céntimo con lo que muestra Binance.

**Si algo falla:**
- No dispara: la notificación está agrupada/cortada → en Binance activa vista previa completa;
  en MacroDroid usa "contiene USDT de" sobre el TEXTO (no el título).
- Dispara pero `monto` vacío: el idioma de Binance cambió → usa los patrones en inglés:
  título `You have received`, monto `of ([0-9][0-9.,]*) USDT`, fecha `on (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})`.
- HTTP 401: la clave no coincide con `MACRODROID_CLAVE_VERCEL` de Vercel.
- HTTP 200 sin fila: revisar Panel → Pagos (buscar por la referencia); si la red del teléfono
  falló a mitad, el reintento la guarda (es seguro).

## 4. Fase 2 — lo que falta construir en la tienda (NO implementado todavía)

Checklist para cuando se implemente (respetar COMMON_MISTAKES #1, #20, #22, #23 y #24):

1. **SQL** (`supabase/binance_usdt.sql`, aditivo): origen `binance_usdt` en el CHECK de `pagos`;
   tabla `binance_intentos` (usuario, juego, paquete, id_jugador, id_pedido único, monto_usdt
   exacto, estado, vence a los 15 min) con **índice único parcial del monto entre intentos
   activos** → la reserva de céntimos es atómica en la base, no en el navegador.
2. **Tasa USDT** de venta en el panel (independiente de `tasa_usd` de precios): el monto se
   calcula SIEMPRE en el servidor.
3. **UI**: opción "Binance Pay (USDT)" en el checkout → muestra el Pay ID/correo de Binance, el
   monto EXACTO a pagar con copia en un toque, cuenta regresiva de 15 min y botón "Ya pagué".
4. **"Ya pagué"**: 3 comprobaciones (al toque, a los ~3 min y a los ~10 min) + **auto-acreditación
   cuando la macro registra el pago** (mismo patrón del soltado automático de Pago Móvil:
   1 intento pendiente + monto exacto + pago posterior al intento). Match exacto al céntimo.
5. **Claim y recarga**: `tomarPago(referencia_sintética, idPedido, juego, precio, {sinSolicitud,
   sinEspera})` → `juego.recargar` con `idPedidoForzado`. El precio que se valida contra el pago
   es el monto USDT reservado (no el precio Bs). Duda → usado + revisión, nunca liberar.
6. **Limpieza**: intentos vencidos liberan el cénimo; los pagos USDT se conservan igual que los
   demás (política de 3 días / huellas permanentes).

Mientras la fase 2 no exista, la macro solo REGISTRA los pagos (auditoría en el panel); la
acreditación de un pago Binance se hace a mano desde el panel (Recarga rápida), como cualquier
pago que llega por fuera.
