# Errores comunes

Errores que ya ocurrieron (o casi) en Level Up. Revisar antes de tocar `api/` o `apps-script/`.

---

## 1. Reintentar operaciones que crean algo

**Síntoma**: pines entregados dos veces, compras de Roblox/Blood Strike duplicadas, filas repetidas en la hoja.
**Regla**: solo se reintenta lo idempotente (leer precios, validar ID, `marcar_usado`, y `verificar_pago`/`obtener_codigo` porque llevan `idPedido`; la ruleta, porque `apps-script/ruleta.gs` devuelve el premio ya anotado si la misma referencia y el mismo jugador repiten). Nunca se reintenta tras un timeout: compras (`api/_lib/juegos/roblox.js`, FazerCards en `freefire.js`), `registrar_*`, `subir_imagen`. Única compra que sí se reintenta (una vez): Central One en `_lib/centralone.js`, porque repite la MISMA `Idempotency-Key` (idPedido) y Central One devuelve el mismo pedido sin cobrar dos veces; nunca generar una llave nueva para reintentar.
**Dónde**: comentario de cabecera de `api/_lib/externo.js` (`reintentarTrasTimeout`).
**Cierre de una recarga ya entregada** (desde 2026-10-16): al cliente se le responde éxito en cuanto FazerCards/el bot confirma; `marcar_usado`, `registrar_finalizado` y `registrar_uso_descuento` corren DESPUÉS de responder con `cerrarEnSegundoPlano` (`_lib/recarga-comun.js`, con `waitUntil`), EN ORDEN, y lo que no se confirme se repite tras 10, 20 y 40 s dentro de los 180 s de la función; solo si sigue fallando se anota el aviso "CIERRE" en "errores". Por eso la ruleta puede encontrar el pago aún "En proceso": ruleta.gs responde `enCierre` y api/ruleta.js lo repite una vez tras 5 s; no volver a tratar "En proceso" como "sin recarga completada". `registrar_finalizado` solo se repite con el script v3 (`VERSION_SCRIPT = 3` en recargas.gs y bloodstrike.gs: ignora un `idPedido` ya anotado, marca `fin_<idPedido>` 6 h en CacheService); con v2 no, porque duplicaría la fila. Al subir un `.gs`, no bajar `VERSION_SCRIPT`.

## 1b. `registrar_finalizado` que falla en todas las recargas

**Síntoma** (2026-10-17): en "errores", "FazerCards aceptó la orden …, pero Apps Script no respondió al cierre (ni tras 3 reintento(s)…): falta anotar la recarga en \"finalizados\"", en cada recarga.
**Regla**: en recargas.gs, `registrarFinalizado` anota la fila, hace `flush` y marca `fin_<idPedido>` ANTES de los pasos secundarios (asignaciones, fazer_card, por_completar, descuentos); cada uno va en su try/catch y lo que falle se anota en "errores" sin tumbar el cierre. La pestaña "finalizados" se crea si falta. `conCandado` devuelve `detalle` (mensaje de la excepción) y Vercel lo copia al aviso del cierre ("Motivo: …"); nunca se reenvía al cliente.

## 2. Ejecutar en paralelo `registrar_error` y `marcar_usado`

**Síntoma**: tras un fallo del bot, el pago queda en "Verificado" y la referencia se puede reutilizar.
**Regla**: las llamadas que cambian el estado del pago van **en orden** (`await` una tras otra), nunca con `Promise.all`.

## 2b. Tomar `{status:"error"}` de Apps Script como éxito

**Síntoma**: recargas en "finalizados" cuyo pago sigue "En proceso"/"Verificado" y sin aviso en "errores".
**Causa**: `marcar_usado` y `registrar_finalizado` iban en paralelo y compiten por el candado de recargas.gs (8 s); el perdedor recibía `{status:"error", ocupado:true}` con HTTP 200 y `marcarReferencia` lo daba por bueno.
**Regla**: `marcarReferencia`/`registrarEnHoja` (`_lib/recarga-comun.js`) solo cuentan como éxito lo que no trae `status:"error"` y repiten si viene `ocupado`. Las llamadas a recargas.gs del cierre van en orden. Reparar los ya afectados: menú "🖐️ Recargas Free Fire" → 🧰 Mantenimiento → ✅ Marcar como Usado los pagos ya finalizados.

## 2c. Devolver un pago a "Verificado"

**Regla** (desde 2026-10-13): ningún error lo libera, ni pago insuficiente ni rechazo del proveedor. Siempre `bloquearPago` (anota en "errores" y marca "Usado"); el cliente sigue por WhatsApp.
**Errores no previstos** (desde 2026-10-15): en Free Fire y Blood Strike, desde que se pide `verificar_pago`/`usar_complemento` el pedido queda en la variable `pedido`; cualquier excepción llega al `catch` general y `responderErrorInesperado` (`_lib/recarga-comun.js`) lo bloquea con `bloquearPorError` (fase "ERROR INESPERADO"). Un `{status:"error"}` de Apps Script (salvo `ocupado`, que no ejecutó nada) se trata como falta de respuesta: `bloquear_pedido` + fila en "errores". Al añadir un paso nuevo, no atrapar la excepción en silencio: si no hay un `bloquear(...)` propio, déjala subir al `catch`. No volver a añadir `marcar_verificado`/`liberar_pedido`. Excepción controlada: en Free Fire el pago insuficiente queda "Por completar" (tampoco es reutilizable) hasta que el cliente complete la diferencia o venza el plazo; nunca pasa a "Verificado".

## 2d. Pagos de MacroDroid que no llegan a "pagos"

**Síntoma**: MacroDroid recibe HTTP 200 pero la fila no aparece.
**Causas vistas**: (1) la URL de MacroDroid era de otro Apps Script; la respuesta ahora trae `libro`, `hoja` y `fila`, y si no los trae, es otro script. (2) El candado: con 8 s de espera, si había una recarga en curso respondía `ocupado` (también HTTP 200) sin guardar; MacroDroid ahora espera `ESPERA_CANDADO_MACRODROID_MS` (20 s). (3) `SocketTimeoutException` hacia `script.googleusercontent.com`: red del teléfono. En MacroDroid hay que reintentar si `respuesta` no contiene `success`; es seguro porque el script detecta la referencia repetida.

## 3. 401 del bot de Railway

**Síntoma**: `El bot rechazó la autenticación (HTTP 401)`.
**Causa**: `RAILWAY_SECRET` (Vercel) ≠ `WEBHOOK_SECRET` (Railway), o se añadieron cabeceras extra.
**Regla**: el bot lee solo la cabecera `x-secret-token`. No añadir `Authorization` ni otras variantes.

## 4. Tiempos que no caben en `maxDuration`

**Síntoma**: Vercel corta la función a mitad de una recarga (estado incierto de pines y pago).
**Regla**: Apps Script tarda 5-15 s en arrancar en frío. Si cambias un tiempo en `TIEMPOS` o en `externo.js`, recalcula el "peor caso" del comentario del endpoint y que siga por debajo de su `maxDuration` en `vercel.json`.

## 5. Responder 500 o filtrar errores internos

**Regla**: falta de variable de entorno → `faltaConfiguracion()` (503). Servicio externo caído → 503 con mensaje para el cliente. El detalle técnico va a `console.error` y a la pestaña "errores" (`informeError()` de `_lib/reporte.js`), nunca al cliente.

## 6. Texto del cliente sin sanear

**Regla**: todo lo que va a Google Sheets pasa por `textoParaHoja()` (evita fórmulas `=IMPORTXML`...). Nombres de paquete → `PAQUETE_VALIDO`. En el frontend, datos dinámicos en HTML siempre escapados (ver `escaparHtml` en `public/admin.html`).

## 7. Desplegar Apps Script con una implementación nueva

**Síntoma**: la tienda deja de funcionar porque la URL `/exec` cambió.
**Regla**: Implementar → Gestionar implementaciones → editar la existente → "Nueva versión". Y para el token: primero `SCRIPT_RECARGAS_TOKEN` en Vercel (y redesplegar), **después** la propiedad `TOKEN_VERCEL` en Apps Script.
**Token obligatorio** (desde 2026-11-08): los 6 scripts (recargas, bloodstrike, mobilelegends, roblox, ruleta, validador) rechazan TODO lo que llegue por POST sin `TOKEN_VERCEL` correcto (los pagos de MacroDroid no: siguen con `MACRODROID_CLAVE` opcional). Si la tienda responde "No autorizado" en todo, falta la propiedad en ese script o no coincide con `SCRIPT_RECARGAS_TOKEN`. `llamarScript` (`_lib/externo.js`) manda el token a cualquier Apps Script: no volver a añadirlo a mano ni limitarlo a unas URLs (antes solo iba a Free Fire y Blood Strike, y Mobile Legends y el validador quedaban sin él).

## 7c. IP del cliente detrás de Cloudflare

**Regla** (2026-11-08): `obtenerIp` (`_lib/limitador.js`) usa `cf-connecting-ip` SOLO si la conexión viene de un rango de Cloudflare (`RANGOS_CLOUDFLARE`); si no, cualquiera inventaría esa cabecera para saltarse los límites. Sin esto, todos los clientes de un mismo nodo de Cloudflare compartían el contador.

## 7b. Mudarse a una hoja nueva

**Regla**: la hoja nueva es otro proyecto de Apps Script: URL `/exec` nueva y propiedades vacías. `ID_HOJA_PAGOS` de bloodstrike.gs, roblox.gs y ruleta.gs apunta a la pestaña "pagos" de la hoja de Free Fire: cambiarlo en los tres EL MISMO DÍA, con la tienda cerrada, junto con `SCRIPT_RECARGAS_URL` (Vercel) y la URL de MacroDroid; si no, un pago puede gastarse en las dos hojas. La herramienta de copia (menú 🚚, `copiarDesdeHojaVieja`) se quitó el 2026-11-02 porque la mudanza ya se hizo: si hace falta otra vez, recuperarla del historial de git (commit 2929afb) y recordar que fija `saldos_por_venta` y `retroactivo_<%>` para que los saldos de los creadores no se recalculen, crear TOKEN_VERCEL/MACRODROID_CLAVE y copiar `appsscript.json` (permisos de Firestore).

## 8. Otros

- Log `⚠️ precios:…: Apps Script falló (Apps Script lento)`: ya no sale cuando Apps Script solo tarda más de 1,5 s (`conCache` responde con la copia y renueva en segundo plano). Si aparece "falló" o "no se pudo renovar", Apps Script sí respondió con error.
- Precios que no se actualizan tras cambiar la hoja: la renovación en segundo plano de `conCache` necesita `waitUntil` (@vercel/functions); sin él Vercel congela la función al responder y la copia vieja dura hasta 6 h. No quitarlo.
- Precios viejos con `x-vercel-cache: STALE`: no volver a poner `stale-while-revalidate` en `cabecerasCachePrecios`; la CDN servía la copia vieja varios minutos tras cambiar la hoja.
- Aviso `DEP0169 url.parse()` en Vercel: no es nuestro código; se oculta con `NODE_OPTIONS=--disable-warning=DEP0169`.
- Contador del inicio en 0 los días 1 a 12 (2026-11-01): `appendRow` con "01/11/2026 …" hace que la hoja (configuración regional de EE. UU.) lo guarde como fecha del 11 de enero; del 13 al 31 queda como texto. `contarFinalizadosHoy` acepta los dos órdenes. Cualquier código nuevo que lea la fecha de una pestaña debe contar con que puede venir como `Date` con el día y el mes al revés.
- Archivo nuevo de `public/` con 404 aunque ya está desplegado (2026-10-30, `whatsapp-cliente.js?v=1`): Cloudflare guardó el 404 de una consulta hecha ANTES de que Vercel terminara. No pedir la URL nueva hasta ver la página ya publicada; si pasó, subir el `?v=` en las páginas.
- Ruleta que "no gira" en el celular (2026-10-30): `css/ligero.css` quita TODAS las transiciones y la rueda gira con una de 4 s; saltaba al resultado (1440° = 4 vueltas, mismo lugar). `#ruletaGiraAuto` tiene su excepción en ligero.css: lo que deba moverse para funcionar (no de adorno) necesita la suya.
- JS/CSS de `public/` que cambian y el cliente no ve: Vercel los sirve con caché de 4 h (el HTML no). Al cambiar un archivo compartido, subir el `?v=` con el que lo incluye cada página (p. ej. `aviso-codigo.js?v=3`).
- Modelos `gemini-1.5-*` retirados (404). Por defecto `gemini-2.5-flash` vía `GEMINI_MODEL`.
- `firebase-admin` se importa de forma perezosa en `_lib/limitador.js` para no alargar el cold start: no moverlo a un `import` estático.
- Variable nueva → documentarla en `.env.example`. Nunca leer ni editar `.env`.

## 8a-bis. `obtener_codigo` responde "ocupado" y la recarga va a revisión (2026-11-15)

**Síntoma**: muchas recargas de Free Fire "En revisión" con la incidencia "Apps Script no entregó códigos: ⚠️ Sistema ocupado procesando otra transacción" (7 en un día, 5 en 20 minutos con mucho movimiento). El pago queda usado y la recarga hay que hacerla a mano.
**Causa**: dos recargas a la vez compiten por el candado de recargas.gs; la que pierde recibe `{ status: "error", ocupado: true }` SIN que se haya hecho nada, y freefire.js lo trataba como "no entregó códigos".
**Regla**: con v2, `obtener_codigo` es idempotente (idPedido): si responde `ocupado`, freefire.js lo repite durante `TIEMPOS.ocupadoMs` (20 s) antes de bloquear. Las que ya quedaron en revisión: panel → Revisión → "🔁 Hacer de nuevo" (_lib/revision.js).
**Solución de fondo** (2026-11-15): panel → Resumen → "Free Fire: cómo se piden las recargas" = "Directo a Central One" (configuracion `ff_modo` = "central_one", `centralOneDirecto()` en freefire.js, copia de 30 s): la recarga NO llama a obtener_codigo (ni candado ni "ocupado"); solo registrar_finalizado toca la hoja, después de responder. En ese modo no hay fila en "fazer_card"/"asignaciones_pines" (anotarOrdenFazer no encuentra fila y no hace nada; el webhook manda estado_fazer igual y la hoja responde "no encontrado") y un paquete que no se puede pedir va a Revisión (bloquear) en vez de "sin_codigo". El menú 🔀 Modo de recarga de la hoja solo cuenta con "Como antes".

## 8a. `obtener_codigo` lento en modo API

**Síntoma**: `[3. OBTENCIÓN DE CÓDIGOS] Tiempo agotado (15 s)` aunque el modo sea API (FazerCards). No es un choque: en modo API `obtener_codigo` no toca los pines, pero es quien lee el modo y anota la fila de "fazer_card", así que Vercel no puede saltárselo.
**Causa**: `buscarAsignacion` leía toda la pestaña "asignaciones_pines" dentro del candado. **Regla**: las búsquedas por id dentro del candado van con TextFinder sobre una columna (`buscarAsignacion`, `filaDePago`, `buscarFilaFazer`), nunca con `getDataRange()` de una pestaña que crece.

## 8b. Orden de la compra de Roblox (`apps-script/roblox.gs`)

**Regla**: buscar pago y código sin tocar nada → marcar pago "Usado" → marcar el código `USADO-…` → anotar en "Exitosas" y compactar. Lo que va después de gastar el pago (registro, compactar) va en try/catch y nunca impide devolver el código al cliente. El stock que ve el cliente es solo disponible/pocos/agotado. Pago insuficiente: con la huella de la clave (`claveHash`) el pago queda "Por completar" y la compra en "por_completar"; `tipo: "completar"` (`completarCompra`) busca el código ANTES de gastar el pago nuevo y al entregar marca TODOS los pagos "Usado". Tampoco se reintenta.
**Central One (sin códigos guardados)**: primero siempre los de "Codigos". Solo con `api: true` (Vercel con `roblox_nuevo`) y product_id en la fila 3 roblox.gs reserva: pago "En proceso" ANTES de comprar, nunca "Usado" (si no se compra, `liberar_api` lo devuelve a "Verificado"). `entregar_api`/`liberar_api`/`nota_api` solo cambian una fila de "pedidos_api" que empieza por ⏳: Vercel y el webhook pueden llamarlas a la vez o repetirlas. Si el código tarda más de 150 s, el cliente ve "en proceso" y el webhook lo anota como "📲 ENVIAR POR WHATSAPP". El 🔄 reemplaza toda PreciosRoblox con las tarjetas de Robux GLOBAL y de EE. UU. con stock (`REGIONES_ROBLOX`). Un paquete se identifica por `claveDePaquete` (número de Robux + "-EEUU" si el nombre dice "EE. UU."), en PreciosRoblox y en "Codigos": nunca volver a comparar solo los números, porque "800 Robux" y "800 Robux EE. UU." son paquetes distintos; una columna de "Codigos" con códigos de EE. UU. debe llamarse "800 Robux EE. UU."; "Codigos" es opcional (si existe, su columna se busca por el número de la fila 1). Un paquete "agotado" en la tienda sin códigos guardados = falta `roblox_nuevo`, falta publicar roblox.gs o Central One no tiene stock (el log de Vercel dice cuál). El código nunca va a los logs de Vercel.

## 9. Recalcular la comisión de los creadores desde D

**Síntoma**: al cambiar el % de comisión o la tasa, el pendiente de un creador cambia sobre ventas ya hechas.
**Regla**: H (total) y J (pendiente) de "Descuentos" son saldos: solo los suma `sumarComisionCreador` en cada venta y los baja Registrar pago. Nunca volver a calcularlos como D × % ÷ tasa. Si se cambia el % y hay que aplicarlo a ventas pasadas, usar `pasarVentasAnterioresAlPorcentaje` (venta por venta, cada una con su tasa).

## 9b. Webhook de FazerCards (`api/fazer-webhook.js`)

**Regla**: FazerCards espera un 200 en menos de 10 s; con otra respuesta reintenta (1, 5 y 30 min) y tras 50 fallos seguidos **desactiva el webhook** (reactivarlo en su panel). Por eso solo se responde 401 (firma mala) o 503 (la hoja no respondió); lo demás, incluidas las órdenes de Blood Strike (misma cuenta), es 200. La firma se calcula sobre el cuerpo **crudo**: no leer `req.body` antes de `leerCuerpoCrudo`. Si el log muestra siempre "firma inválida", `FAZER_WEBHOOK_SECRET` no coincide con el del panel. `estado_fazer` espera el candado solo 4 s (`ESPERA_CANDADO_WEBHOOK_MS`).
Desde 2026-10-21 Free Fire ya no pide a FazerCards (compra en Central One, ver 9d): este webhook solo actualiza las órdenes anteriores.

## 9c. Central One (Blood Strike)

**Reglas**: la llave (`blood_nuevo`) da acceso a todo el saldo: solo en Vercel; la API no acepta navegador ni `?api_key=`. El precio NO se manda (el servidor lo calcula; un campo desconocido en la línea da 400). `target_payload` se arma con el `target_schema` del catálogo, no fijo; un `select` solo acepta el `value` de sus opciones. El catálogo se lee como mucho cada 15 min (límite 60 lecturas/min por llave). Un pedido aceptado queda "confirmed": el resultado real llega por `api/centralone-webhook.js` (si el webhook no está registrado en el portal, un fallo de entrega NO llega a "errores"). `order.failed` no es definitivo: puede llegar `order.delivered` después (bloodstrike.gs avisa en "errores"). Los avisos pueden repetirse y llegar desordenados: bloodstrike.gs ignora un `sequence` menor que el último del pedido (CacheService 6 h). No hay sandbox: cualquier pedido gasta saldo real.
**Despliegue**: 1) bloodstrike.gs con el menú 🩸, llave (🔑) y 🔄 Traer productos; escribir los precios en la fila 2 (sin precio no se vende: antes se habría cobrado 0); 2) `blood_nuevo` y `CENTRALONE_WEBHOOK_SECRET` en Vercel; 3) bloodstrike.gs (estados de Central One); 4) desplegar Vercel; 5) registrar el webhook en el portal. Con un product_id vacío el paquete responde "no disponible" sin tocar el pago. No borrar ni mover la fila 3 de PreciosBlood a mano: es con lo que se compra.
**Qué trae el 🔄** (desde 2026-10-26): solo oro, pases (incluida la Bolsa de la Suerte) y membresías, según el nombre ya traducido (`esProductoTiendaBlood`); cofres, cupones, preventas, Cornucopia y ofertas ("0.99 DEAL") se dejan fuera. Un producto nuevo con otro nombre en Central One no aparece hasta agregarlo a `TRADUCCIONES_BLOOD` o al filtro.

## 9d. Central One (Free Fire, desde 2026-10-21)

**Reglas**: llave `freefire_nuevo` (catalog:read, orders:read, orders:write) solo en Vercel. El product_id sale de la fila 3 de "precios" (`obtener_precios` lo manda como `producto`; freefire.js lo quita antes de responder al navegador). 220 = "2x<product_id de 110>": dos pedidos seguidos con Idempotency-Key `ff-<idPedido>-1` / `-2` (uno solo: `ff-<idPedido>`); el webhook reconoce Free Fire por ese `ff-` y lo manda a recargas.gs (`estado_fazer`, con `sequence`). Antes de `obtener_codigo`, `prepararCentralOne` comprueba catálogo, stock y `target_schema`: si no se puede pedir, en modo API el pedido va a "sin_codigo" con el motivo (sin gastar saldo) en vez de bloquear el pago. Rechazo o incierto con el pedido ya enviado → `bloquear` (si el primero de dos sí entró, el motivo lo dice). Los precios los escribe el dueño en la fila 2: el 🔄 conserva el de cada product_id (o, la primera vez, el de la misma `clavePaquete`) y deja vacíos los nuevos (no se venden). En modo API, una columna con "SIN STOCK" en la fila 5 no se muestra. `clavePaquete` (freefire.js y recargas.gs) y `esTarjeta` (freefire.html) deben coincidir: un nombre con letras además de "Diamantes" es un producto con nombre ("Pase de Subida de Nivel" → `pase_de_subida_de_nivel`).
**Despliegue**: 1) Vercel con `freefire_nuevo` (y `CENTRALONE_WEBHOOK_SECRET`, que ya está); 2) recargas.gs como Nueva versión; 3) 🔑 y 🔄 en el menú "🖐️ Recargas Free Fire", poner los precios; 4) validador.gs como Nueva versión (Free Fire valida el ID en Central One); 5) elegir "🛒 API de Central One". Con un Vercel anterior, el modo API mandaría todo a "sin_codigo" (sin product_id): no se pierde nada, pero es manual.

## 9e. Mobile Legends (Central One, desde 2026-10-22)

**Reglas**: el producto pide DOS datos (ID y Zona ID): `datosParaPedido` recibe `zona` y solo arma el pedido si el `target_schema` tiene exactamente dos campos de texto y uno se llama zone/zona/server/servidor (`CAMPO_ZONA`, igual en validador.gs); si no, bloquea sin crear pedido. Nunca mandar la zona pegada al ID. La Idempotency-Key lleva el prefijo `ml-`: sin él, el webhook mandaría el aviso a Free Fire/Blood Strike y "pedidos" nunca se actualizaría. Los finalizados se escriben en la hoja de Free Fire con `openById`: la cuenta que publica mobilelegends.gs debe poder editar esa hoja. Si el 🔄 dice que no hay productos de la región, agregar la región en `REGIONES_CENTRALONE`. Central One tiene también la familia "Mobile Legends Especial" con productos de nombres iguales a los normales: filtrar por palabras no basta, se filtra por familia exacta (`esFamiliaNormalML` en mobilelegends.gs, `esFamiliaExacta` en validador.gs, desde 2026-11-11); si Central One renombra la familia normal, el 🔄 avisa con las familias que hay y no cambia nada.
**Despliegue**: 1) hoja nueva + mobilelegends.gs (🧱, 🔑, 💲, 🔄) y publicarlo como aplicación web (autorizar Sheets de la hoja central); 2) `SCRIPT_MLBB` en Vercel (la llave es `blood_nuevo`, la misma de Blood Strike); 3) validador.gs como Nueva versión; 4) desplegar Vercel; 5) TOKEN_VERCEL en mobilelegends.gs si Vercel tiene SCRIPT_RECARGAS_TOKEN. El webhook de Central One no se toca en el portal (es la misma URL).

## 10. Bot de Railway: `BlockingIOError: [Errno 11] Resource temporarily unavailable`

**Síntoma**: todas las recargas de Free Fire caen en "errores"; el log del bot muestra ese error al abrir Playwright (`async_playwright()`).
**Causa**: el contenedor se quedaba sin procesos: Chromium y su Playwright se abrían en cada canje, sin init que recogiera los procesos terminados (zombis) y con canjes en paralelo.
**Regla** (repo `bot-levelup`): `tini` como ENTRYPOINT en el Dockerfile, un solo Chromium reutilizado (contexto nuevo por canje, cerrado en `finally`), un canje a la vez (`asyncio.Semaphore(1)`) y 503 si el navegador no abre (Vercel lo trata como "no procesado" y devuelve los pines). Mientras el bot falle, usar el modo manual de recargas.gs (menú "🖐️ Recargas Free Fire").

## 11. Tienda con el pie legal al lado de la tarjeta (2026-10-22)

**Síntoma**: en Free Fire, Blood Strike y Roblox la tarjeta salía angosta, con los precios cortados, y el pie legal a su derecha sin estilo.
**Causa**: al insertar el bloque "TEMA …" antes de `</style>` se reemplazó también la línea `<link rel="stylesheet" href="css/pie-legal.css">` (es la que pone `flex-wrap` en `body.pagina-juego`).
**Regla**: al tocar el final del `<style>` de una tienda, comprobar que siguen los tres `<link>` (pie-legal, descuento, aviso-codigo). Revisar a 360 y 390 px con capturas reales, no solo la sintaxis: Edge sin interfaz no baja de ~500 px de ventana, así que la página se mete en un iframe del ancho del celular.

## 12. Tiendas lentas en celulares sencillos (2026-10-23)

**Síntoma**: en teléfonos baratos o con datos lentos la tienda tardaba en mostrar los precios y se trababa al bajar.
**Causa**: el `<script type="module">` de cada tienda importaba el SDK de Firebase (~300 KB) solo para leer los datos de Pago Móvil, y TODO el módulo (catálogo, chat, verificación) esperaba esa descarga; además, muchas capas con `backdrop-filter` (una dentro de otra) y animaciones sin fin.
**Regla**: no volver a importar Firebase en las tiendas: usar `DatosPago.leer()` (`js/datos-pago.js`). En celulares (todos, desde 2026-10-23: con solo detectar los baratos seguía trabándose) `css/ligero.css` apaga desenfoque, animaciones, transiciones, filtros y sombras grandes; al cambiarlo, subir el `?v=` de su `href` en el script del `<head>` de TODAS las páginas (Cloudflare); si una clase nueva arranca con `opacity: 0` y aparece con una animación, agregarla ahí con `opacity: 1` (en modo ligero las animaciones duran 0,01 ms). Los indicadores de "cargando" se reactivan en ese mismo archivo. Caché (`vercel.json`): imágenes 1 día; `css/` y `js/` piden 5 min, pero **Cloudflare está delante del dominio** y les pone 4 h (`max-age=14400`, `cf-cache-status: HIT`). Al cambiar un `.js`/`.css` compartido, subir el `?v=N` de su `<script>`/`<link>` en las páginas (como `aviso-codigo.js?v=3`); al cambiar una imagen, cambiarle el nombre.
**Cloudflare también guarda los 404** (1 día, 2026-10-26): pedir la URL de un archivo nuevo antes de que Vercel termine de desplegar deja el 404 en caché aunque el archivo ya exista. No probar URLs nuevas hasta que el despliegue esté listo (o probar con `?x=1`); si ya pasó, cambiar el `?v=` con que se pide (las imágenes de `img/productos/` van con `?v=N`).

## 11. Columnas nuevas en pestañas que ya existen

**Regla** (desde 2026-10-30, columna "WhatsApp"): una columna nueva va SIEMPRE al final, nunca en medio (las filas viejas se correrían). Si una función usa `COLUMNAS_X.length` como "la última columna" (la casilla de "sin_codigo", la nota de "pedidos_api"), cambiarla por una constante con su número antes de agregar la columna. Antes de leer o escribir esa columna, `asegurarTituloWhatsapp` (o similar) amplía la pestaña: "✂️ Quitar filas y columnas vacías" puede haberla recortado y `getRange` fuera del límite lanza error.

## 13. Borrar pestañas de la hoja de Free Fire (2026-11-02)

**Regla**: solo con el menú "🖐️ Recargas Free Fire" → 🧰 Mantenimiento → 🧹 Ordenar pestañas (`ordenarPestanas`): nunca borra las de `GRUPOS_DE_PESTANAS` (pagos, finalizados, errores, precios, descuentos, config, codigos, sin_codigo, fazer_card, por_completar, ruleta, asignaciones_pines, movimientos_descuentos, pagos_creadores), guarda antes una copia completa en Drive y deja las que una fórmula de otra pestaña usa. Si una función nueva de recargas.gs (o de otro script que abre esta hoja con `openById`, como mobilelegends.gs con "finalizados") empieza a usar una pestaña nueva, agregarla a `GRUPOS_DE_PESTANAS` ANTES de volver a usar el botón; si no, la borra. También quita los activadores cuya función no está en `ACTIVADORES_VALIDOS`: un activador nuevo va en esa lista.

---

## Premio de cliente fiel, Mis recargas y seguimiento manual (desde 2026-11-12)

**Precio con premio**: lo decide SIEMPRE el servidor (_lib/fidelidad.js). La página solo muestra el catálogo que devolvió `accion=fidelidad` y manda la firma; si se cambia la regla del premio, cambia a la vez lo que ve la página y lo que se cobra (si no, el cliente paga de menos y sale "Pago insuficiente").
**Roblox**: el premio va como `montoACobrar` SIN `codigoDescuento`. Si se mandara un código inventado ("FIDELIDAD"), al completar un pago Vercel intentaría anotar su uso en "Descuentos".
**manuales.gs v3**: la columna "código descuento" ya NO es la última (después va "avisar al cliente"): leerla con `COL_CODIGO`, nunca con `COLUMNAS_PEDIDOS.length - 1`.
**Comprobante**: nunca agregar el código de Roblox ni datos de la cuenta manual (correo/contraseña) a la imagen: se comparte por WhatsApp.

---

## Apps Script sin TOKEN_VERCEL: validador y Mobile Legends (2026-11-12)

**Síntoma**: Free Fire siempre decía "⚠️ No pudimos verificar tu ID" (con cualquier ID, real o no); Blood Strike y Mobile Legends dejaban seguir sin comprobar nada.
**Causa**: desde 2026-11-08 validador.gs exige la propiedad del script `TOKEN_VERCEL`, y en ese proyecto no estaba: respondía `{ valid: false, message: "No autorizado" }` a todo. freefire.js lo pasa como "no válido" (la página avisa y deja seguir); bloodstrike.js y mobilelegends.js lo toman como "no se pudo comprobar".
**Mismo día, Mobile Legends**: la página mostraba los precios (GET `obtener_precios`, público), pero al comprar decía "Error al leer la base de datos de precios": la recarga lee los precios por POST, que exige el token, y mobilelegends.gs no tenía `TOKEN_VERCEL`.
**Regla**: todos los Apps Script (recargas, bloodstrike, mobilelegends, roblox, ruleta, validador y manuales) necesitan `TOKEN_VERCEL` = `SCRIPT_RECARGAS_TOKEN` de Vercel. Comprobar con un ID cualquiera: `POST /api/juego?juego=bloodstrike&accion=verificar` debe dar `verificado: true` (existe o no existe), nunca `verificado: false` siempre.

---

## Códigos de descuento en las tiendas manuales (desde 2026-11-12)

**Reglas**: el precio con descuento lo calcula `api/_lib/juegos/manuales.js` sobre el precio de la caché de precios y lo manda como `montoACobrar`; `manuales.gs` (v2) lo acepta solo si es menor que su precio y no menor que la mitad. El uso (+1 y la comisión del creador) se anota en la hoja de Free Fire SOLO si el pago alcanzó: con pago incompleto la nota del pedido dice "El uso del código NO se anotó…" y hay que anotarlo a mano al completar (o no, si se devuelve el dinero). En "movimientos_descuentos" el jugador va como `WhatsApp +58…`: nunca mandar el correo de la cuenta (va junto a la contraseña).
**Despliegue**: con manuales.gs v1 publicado, Vercel responde "Los códigos de descuento aún no están disponibles" y no toca el pago; al publicar la v2 (Nueva versión) se activan solos en ~1 minuto (caché de precios).
**Caché**: un código desactivado en "Descuentos" sigue valiendo hasta 60 s (conCache de `obtenerDescuento`, igual en todas las tiendas).

---

## Imagen pedida antes de subirla: Cloudflare guarda el 404 un día

**Síntoma** (2026-11-12): las tarjetas de FC Mobile, COD Mobile y Clash Royale del inicio salían "a veces" sin foto.
**Causa**: el inicio pedía `fcmobile.jpg` desde un despliegue en el que la imagen aún no existía. `vercel.json` pone `max-age=86400` a TODO `.jpg/.png/.webp/...` (también a la respuesta 404) y Cloudflare guardó ese 404 un día; según el servidor de Cloudflare que respondiera, salía o no la foto (`onerror="this.remove()"` la quita).
**Regla**: nunca enlazar una imagen que todavía no está en el repositorio; subirla en el mismo commit que la usa. Si ya pasó, cambiar la URL (`?v=N`), porque el 404 guardado no se borra desde aquí. Comprobar con `curl -sI https://www.levelupstore.online/<imagen>` (`HTTP 404` + `cf-cache-status: HIT` = 404 guardado).

## Perfil con Supabase: lo que rompe el historial (desde 2026-11-13)

**Regla 1 — el token viaja por la envoltura de fetch**: `public/js/sesion.js` reemplaza `window.fetch` y solo agrega `Authorization` a los POST que van a `/api/recargar`. Si una tienda guarda su propia copia de `fetch` antes de que cargue sesion.js, o llama a otra ruta para comprar, sus compras NO llegan al perfil (sin error visible). sesion.js va en el `<head>` con `defer`, antes de los demás scripts de la tienda.
**Regla 2 — la fila sale de anotarRecarga**: `api/_lib/historial.js` solo guarda la recarga si la tienda llamó a `anotarRecarga` (_lib/fidelidad.js) durante esa petición. Una tienda o un camino nuevo que encuentre el pago sin llamarla no aparece en el perfil ni cuenta para el premio de cliente fiel.
**Regla 2b — el premio de cliente fiel es de la cuenta (desde 2026-11-13)**: sale del token de la recarga (`usuarioActual()` de historial.js), así que solo funciona DENTRO de `conHistorial` (api/recargar.js) y la consulta `accion=fidelidad` necesita la cabecera Authorization (sesion.js la agrega solo a `/api/recargar` y `/api/juego?…accion=fidelidad`). Una ruta de compra nueva fuera de conHistorial no suma ni aplica el premio.
**Regla 3 — Google vuelve a perfil.html**: en Supabase → Authentication → URL Configuration, "Site URL" = `https://www.levelupstore.online` y en "Redirect URLs" `https://www.levelupstore.online/**` y `https://levelupstore.online/**`. Sin eso, Google inicia sesión pero Supabase manda al cliente a otra dirección.
**Regla 4 — la llave secreta nunca en public/**: el navegador solo recibe `SUPABASE_PUBLISHABLE_KEY` (por /api/version?config=1). Las tablas `fidelidad`, `fidelidad_usos` y `ventas_paquetes` no tienen políticas y `recargas` solo deja LEER las propias: no agregar políticas de escritura.

## Minijuego "Lluvia de Diamantes": lo que rompe la verificación (desde 2026-11-13)

**Regla 1 — el motor es uno solo**: `public/js/lluvia-motor.js` lo usan la página Y el servidor (api/minijuego.js repite cada partida con él). Cualquier cambio de reglas, velocidades o pesos cambia los puntos de las partidas en curso: subirlo cuando nadie esté jugando y subir el `?v=` del import en js/minijuego.js y del `<script>` en minijuego.html para que el teléfono no use el motor viejo (si no coinciden, las partidas salen "inválidas").
**Regla 2 — determinista**: en el motor nada de Math.random, Date, DOM ni orden de objetos que dependa de algo externo. Solo `e.azar()` (semilla del servidor) y pasos fijos de 1/60 s. Lo visual (sacudida, estrellas) va en js/minijuego.js.
**Regla 3 — las fichas salen del disparador**: `juego_fichas_por_recarga` (supabase/minijuego.sql) sobre la tabla `recargas`: solo recargas con sesión, de las 4 automáticas, al pasar a `completado` (una vez por pedido; `reembolsado` las quita). Bs por ficha: `update juego_ajustes set bs_por_ficha = … where id = 1` (el servidor lo lee cada 5 min).
**Regla 4 — límite de funciones**: con api/minijuego.js hay 12 archivos en api/ (el máximo del plan Hobby de Vercel). Un endpoint nuevo debe ir como acción de uno existente.
**Regla 5 — orden al cambiar la base del minijuego**: si api/minijuego.js llama una función de Supabase con parámetros nuevos (p. ej. `juego_empezar(p_usuario, p_semilla, p_clave)` de la v2), correr PRIMERO el SQL y DESPUÉS desplegar: con la función vieja, PostgREST no encuentra la firma y "Jugar" falla para todos.
**Regla 6 — partidas pendientes en el teléfono**: js/minijuego.js guarda la partida terminada en localStorage (`lluvia_envio_pendiente`) hasta que el servidor la acepta (o responde 400/404/409). Al cargar la página la envía primero. No borrar esa clave en otro lado.

## Pestaña "pagos" compartida por 5 Apps Script: doble gasto (corregido 2026-11-13)

**Causa**: recargas.gs, bloodstrike.gs, mobilelegends.gs, manuales.gs y roblox.gs toman pagos de la MISMA pestaña "pagos" (hoja central) y cada uno tiene SU LockService: los candados no se excluyen entre proyectos. Dos juegos podían leer el mismo pago "Verificado" a la vez y entregar dos recargas.
**Regla**: todo cambio de estado de un pago (Verificado → En proceso / Usado / Por completar) pasa por `reclamarPago(hoja, fila, pedido, estado)` (bloque igual al final de los 5 scripts): anota el pedido en la columna H, espera ESPERA_RECLAMO_MS y solo sigue si la H tiene su pedido y el pago sigue libre. Un script nuevo que tome pagos de esa pestaña DEBE usarlo. No usar la columna H de "pagos" para otra cosa.
**Pagos vencidos**: `pagoVencido(fecha de la columna A)`: más de DIAS_PAGO_VALIDO (3) días no se toman solos (MENSAJE_PAGO_VENCIDO → WhatsApp).


## Aviso de Central One antes que la fila del pedido (corregido 2026-11-13)

**Síntoma**: pedido de Central One "En proceso" para siempre en el perfil y sin fichas del minijuego, aunque la recarga llegó.
**Causa**: `_lib/historial.js` guarda la fila del pedido DESPUÉS de responder al cliente (waitUntil); si el webhook confirmaba la entrega antes, `actualizarEstado` no encontraba la fila y no hacía nada, y luego la fila nacía `en_proceso`.
**Regla**: `actualizarEstado` pide las filas cambiadas (`actualizar(..., columnas)`); si no cambió ninguna y el pedido todavía no existe, repite tras 3, 6 y 9 s (caben en los 30 s del webhook). Todo aviso que cambie una fila guardada "después de responder" debe contar con que puede llegar antes.

## Códigos de descuento: crearlos en la hoja ya no sirve (desde 2026-11-13)
Los códigos viven en Supabase (`codigos`) y se manejan en admin.html → Creadores. Uno creado solo en la pestaña "Descuentos" de la hoja no funciona (la tienda pregunta a Supabase; la hoja es solo el respaldo si Supabase no responde). La comisión nunca se recalcula desde `ventas_bs`: ese total cuenta desde siempre y la comisión desde 2026-10-13. `usos`, `ventas_bs` y `comision_usd` solo suben (disparador codigos_solo_suben).

## Pagos en Supabase: nunca adivinar el motor ni dejar que un pago usado renazca (2026-11-14)
- `motorPagos()` (_lib/motor-pagos.js) falla si una instancia nueva no puede leer `pagos_motor`: si adivinara "hoja", cobraría con la hoja pagos que en Supabase ya están usados (la hoja no se entera: guarda la referencia como número y pierde el cero inicial; el espejo marca las dos variantes).
- No se borran filas de `pagos` ni huellas de `pagos_usados`. Las huellas usadas se conservan permanentemente; `pagos_tomar` las revisa por los últimos 6 antes de responder `no_existe`, así un pago gastado no termina en "Revisar pagos".
- Manuales: si la hoja responde "ocupado" el pago se libera; cualquier otro error lo deja usado (no se sabe si el pedido se anotó). Roblox con el motor en Supabase y sin paquetes de Supabase: 503, nunca la hoja.

## 10. Contraseñas de las tiendas manuales (desde 2026-11-16)

**Regla**: la contraseña del cliente (FC Mobile, COD Mobile) se cifra en Vercel (`_lib/cifrado.js`) ANTES de tomar el pago y solo se guarda cifrada en `pedidos_manuales.clave_cifrada`; el panel no puede leer esa columna (permiso por columnas) y la pide a `accion=clave`. Nunca escribirla en logs, en `nota` ni en `recargas`. Cambiar `CLAVE_MANUALES` en Vercel deja ilegibles las ya guardadas con la anterior ("m1:"); las "t1:" dependen de `SCRIPT_RECARGAS_TOKEN`.

## Pago completado: el aviso de Central One no encontraba el pedido (corregido 2026-11-16)

**Síntoma**: un pago insuficiente que el cliente completaba quedaba "completado" en `recargas` aunque Central One fallara después, y en Roblox el código que llegaba por el aviso se perdía.
**Causa**: completar crea un idPedido NUEVO (el que va a Central One como Idempotency-Key), pero la fila de `recargas` conserva el del primer pago; `actualizarEstado` del webhook buscaba el nuevo y no existía.
**Regla**: toda tienda que complete un pago llama a `pedidoDeEntrega(idPedido)` (_lib/historial.js) en cuanto `usar_complemento`/`pagos_completar` confirma el pago completo; `completarFila` renombra la fila a ese id (solo si sigue "incompleto") y usa "en_proceso" si Central One aún no confirmó. Una tienda nueva con pago por completar debe hacer lo mismo.

## 13. Ventana nueva que queda DETRÁS de la pantalla de la tienda (2026-11-16)

**Síntoma**: con "Revisar pagos", el cliente se quedaba para siempre en "Verificando pago y bloqueando referencia": la ventana "Estamos verificando tu pago" (js/pago-manual.js) sí se abría, pero debajo.
**Causa**: las tiendas usan z-index 10000-30000 (#pantallaProcesando, modales) y la ventana tenía 1100. La prueba con capturas no lo vio porque se llamó a fetch sin abrir antes la pantalla de "procesando".
**Regla**: toda ventana que se abra encima de una tienda (css/pago-manual.css, css/aviso-juego.css) va con z-index ≥ 2147482000. Al probarla, abrir antes #pantallaProcesando como lo hace la tienda.

## 14. Escribir texto libre en `recargas.motivo_fallo` (2026-11-16)

**Síntoma**: al rechazar en "Revisar pagos", el pedido del cliente se quedaba en "Verificando pago" (pendiente) en vez de "Pago rechazado"; sin error visible.
**Causa**: `recargas.motivo_fallo` y `motivo_accion` tienen la regla de la base `^[a-z_]{1,40}$` (solo códigos). El PATCH con "rechazo:<texto>" fallaba ENTERO (tampoco cambiaba el estado) y el `.catch` solo lo anotaba en el log.
**Regla**: en motivo_fallo solo códigos (`pago_rechazado`, `pago_no_tomado`, `invalid_player`…); el texto para el cliente va en `nota_admin` (≤ 500) con un prefijo conocido (`❌ Pago rechazado: `, PREFIJO_RECHAZO de _lib/pagos-manual.js), que leen consultar-ordenes.js y perfil.js. Antes de escribir una columna nueva, mirar sus CHECK (`pg_constraint`).

## 15. Cloudflare guarda el JS VIEJO con el `?v=` nuevo (2026-11-16)

**Síntoma**: tras subir admin.js?v=46, Cloudflare servía con ese `?v=` el archivo anterior (HIT, otro tamaño): el panel no tenía el botón nuevo.
**Causa**: se pidió la URL nueva mientras Vercel todavía publicaba (el HTML ya era el nuevo, el JS salió de la versión anterior) y Cloudflare la guardó 4 h.
**Regla**: después de desplegar, comprobar el JS con `?v=N&x=<algo>` (sin caché) y compararlo con `?v=N`; si difieren, subir otra vez el `?v=`. No pedir la URL nueva hasta que el despliegue termine (igual que los 404 de la regla 12).

## 16. La misma referencia con otro formato (banco vs. MacroDroid) (2026-11-16)

**Síntoma**: …68018: MacroDroid anotó `932038468018` (12 dígitos, libre) y el administrador soltó la solicitud escribiendo `0050938468018` (13 dígitos, como sale en la app del banco). Se guardó un pago nuevo para la recarga y el de la macro quedó LIBRE (cualquiera con "68018" se llevaba otra recarga).
**Regla**: una referencia se identifica por sus últimos 5 + monto + fecha, no por el texto completo. Al soltar CON referencia, `otroFormato` (_lib/pagos-manual.js) frena si ya llegó (3 días) un pago con los mismos 5 dígitos escrito distinto y devuelve `{ llego }`: el panel ofrece usar ese o confirmar que es otro (`distinto`). Al revés (la notificación llega después) lo cubre `pagoYaSoltado` en pagos.js. El panel además rellena la referencia de la macro en la fila.

## 17. Una misma referencia para dos pedidos en "Revisar pagos" (2026-11-17)

**Síntoma**: …91799 quedó dos veces pendiente (2394 y 572 Diamantes, dos ID distintos, misma IP, 3 min de diferencia).
**Causa**: la regla era una pendiente por referencia + juego + ID: con otro ID se creaba otra solicitud.
**Regla**: una sola pendiente por referencia (últimos 5), sin importar juego, ID ni teléfono (índice `pagos_solicitudes_una_pendiente_por_referencia`). Solo el MISMO idPedido la reutiliza; cualquier otro pedido recibe `motivo: 'repetida'` ("Referencia repetida") y no se anota nada.

## 18. Una segunda lista de los mismos creadores tapó la de siempre (2026-11-18)

**Síntoma**: "no me aparecen los datos de pago ni el botón Ya le pagué" en Panel → Creadores.
**Causa**: la tarjeta nueva de inscripciones traía su propia lista de creadores (sin datos de pago ni botones) y estaba ARRIBA de la lista "Códigos"; el administrador miraba esa.
**Regla**: un dato nuevo de algo que ya tiene su lista va DENTRO de esa lista (aquí: la semana en cada tarjeta de código, `semanaPorCodigo`), no en una lista aparte. Y al mover bloques de admin.html, buscar el título dentro de su `<section>`: "Códigos" existe también en Canjes.

## 19. Un archivo nuevo en `api/` rompe el despliegue (2026-11-20)

**Síntoma**: Vercel no publica ("No more than 12 Serverless Functions can be added to a Deployment on the Hobby plan").
**Regla**: `api/` ya tiene 12 funciones (el máximo del plan gratis). Lo nuevo va como `accion` dentro de una existente (`api/juego.js` despacha a `_lib/…` con import dinámico: canjes, revisión, pagos, Arena). Nunca crear `api/<nuevo>.js` sin quitar otra.

## 20. Un pago que da dos recargas al soltar sin referencia (2026-11-20)

**Síntoma**: el cliente recargó con el pago real (llegó tarde por la macro) y después se soltó su solicitud de "Revisar pagos" SIN referencia completa: dos recargas por un pago (ID 8081285854, 110 Diamantes, 19-20/11).
**Causa**: la revisión antes de soltar solo miraba la tabla `pagos`, y la limpieza diaria ya había pasado el pago usado a `pagos_usados`.
**Regla**: toda revisión de "¿ya llegó/se usó un pago con estos 5 números?" mira `pagos` **y** `pagos_usados` **y** las `recargas` hechas con esos 5 números (`_lib/pagos-manual.js`). Y en el panel: si la macro trae el pago de alguien que espera en "Revisar pagos", NO marcarlo usado a mano: soltar la solicitud con esa referencia completa. El vigilante (`supabase/vigilante.sql`) avisa de ambos casos.

## 21. URLs firmadas de Supabase Storage y derivación del chat

**Síntoma**: las imágenes privadas de soporte aparecen rotas, o cualquier mensaje general de compra termina en "esperando operador".
**Causas y reglas**:
- Storage puede devolver `signedURL` como ruta relativa `/object/sign/...`; antes de enviarla al navegador debe construirse como `<SUPABASE_URL>/storage/v1/object/sign/...`. Verifica la URL final en los dos consumidores (mini chat y panel admin), no solo que exista `imagen_url`.
- Si Gemini falla, no equivale automáticamente a que el caso necesite una persona: ofrece una pregunta aclaratoria. Deriva solo ante solicitud explícita, problema de pago, problema concreto de pedido que no se pudo resolver, o instrucción explícita de derivación en la respuesta.
- Las burbujas e imágenes deben tener `min-width: 0`, `max-width: 100%` y `overflow-wrap: anywhere`; el indicador de operador no debe ir superpuesto al área desplazable ni a los controles.

## 22. Montos de MacroDroid con separadores distintos

**Síntoma**: el banco muestra 4.000 Bs, pero el monto guardado en `pagos` no coincide o queda en cero.
**Causa**: MacroDroid puede enviar formatos `4.000,00` (Venezuela) o `4,000.00` (EE. UU.); el parser anterior no interpretaba correctamente el segundo y la API permitía guardar un monto cero.
**Regla**: `limpiarMontoVES` debe manejar ambos formatos y variantes con espacios; `pagoRecibido` nunca debe guardar montos `<= 0`. Mantener `monto_texto` para comparar el valor original con `monto` en Admin → Pagos. Si MacroDroid convierte `"4.000"` a número JSON `4` antes de enviarlo, Vercel no puede inferir los tres ceros: mandar el importe como texto o como número `4000`. Los montos cero históricos se revisan en Admin → Control → Conciliación; no corregir automáticamente pagos que ya pudieron usarse.

## 23. Vigencia de pagos: tres días desde que llegó la notificación (hora de Venezuela)
**Regla** (desde 2026-12-08): los pagos `verificado` se pueden usar durante 72 horas desde `pagos.recibido` (cuándo MacroDroid/Supabase recibió el aviso; no la fecha que muestra el banco). La ventana es móvil, no se reinicia a medianoche. Después pasan a `vencido`, pero la fila no se borra. Las filas `usado` y sus huellas en `pagos_usados` tampoco se borran ni vencen. `pagos_tomar` busca libres de los últimos 3 días y, antes de responder `no_existe`/crear solicitud manual, revisa `pagos`, `pagos_usados` y las recargas asociadas: si ya se usó, devuelve el mensaje `usado` y nunca crea una solicitud de revisión. Los pagos incompletos conservan su plazo original de 48 horas. Política SQL final: `supabase/pagos_solo_hoy.sql` (nombre histórico), que se aplica después de `pagos.sql`, `pagos-manual.sql` y `margen-1bs.sql`. Si se vuelve a ejecutar uno de esos scripts base, volver a aplicar la política final.

**Aviso al cliente**: la explicación del corte, el acceso a seguimiento y las FAQ viven en `public/js/pago-manual.js` + `public/css/tienda-ayuda.css`. No añadir un banner grande encima del pago: basta con la FAQ, el enlace a soporte y el recordatorio de no volver a pagar. Mantener el aviso exacto: se mide la hora en que llegó la notificación a Level Up, no la hora bancaria.

## 24. Chat de soporte transaccional: la IA nunca toca el dinero (2026-12-08)
**Regla**: el mini chat (`public/js/soporte-chat.js` + `api/ia-soporte.js`) responde FAQ desde el frontend (datos de Pago Móvil, tiempos, pedidos) sin gastar Gemini; el contexto a Gemini se recorta a 6 turnos + resumen rodante (`soporte_conversaciones.resumen`) y el catálogo solo viaja si hay intención de compra. Al derivar, `soporte_conversaciones.escalado=true` silencia la IA PARA SIEMPRE en ese hilo; `admin_responder` NO lo limpia, solo `admin_reactivar_ia`. La recarga asistida la confirma el cliente con un botón y la ejecuta `api/_lib/chat-compras.js` vía `/api/recargar?accion=chat_comprar` (180 s): intento en `soporte_compras` (único `en_curso` por cuenta) con su `idPedido`, claim atómico con `tomarPago(...,{sinSolicitud:true,sinEspera:true})` y luego `juego.recargar` con `req.idPedidoForzado` = ese mismo id (idempotente en Supabase y Central One). Gemini solo tiene herramientas de SOLO LECTURA (`consultar_referencia`, `mis_recargas`); nunca ejecuta compras. El OCR del adjunto usa el mismo `public/js/lector-referencia.js` (`leerDatos`) que las tiendas. SQL: `supabase/soporte_asistente.sql`.

## 25. Binance USDT por monto único: match EXACTO y claim por referencia completa (2026-12-09)
**Regla**: la notificación de Binance solo muestra 2 decimales → la unicidad es por CÉNTIMOS reservados (`binance_intentos.monto_usdt` único entre pendientes, RPC `binance_reservar`), nunca por 5 decimales. El monto reservado es >= precio (redondeo al céntimo hacia arriba; <5 USDT rango de 10 céntimos). Match EXACTO al céntimo (sin ±1). El claim se hace por referencia COMPLETA con `cambiarPago(referencia,'en_proceso',{soloSi:'verificado',idPedido})` — NUNCA por últimos 5 (la referencia Binance es la fecha/hora UTC y sus últimos 5 podrían chocar con un pago de Pago Móvil). El pago se marca USADO antes de entregar; la entrega va por `rehacerNucleo` (revision.js, sin check de admin) con Idempotency-Key; duda → usado + revisión, nunca liberar. La macro manda `origen:binance_usdt`, `fecha` (el servidor deriva la referencia) y `monto` (puede traer "USDT", se limpia). Push: `pagos.js → binance.alLlegarPago` acredita el ÚNICO intento pendiente con ese monto; si hay 0 o >1, no se auto-acredita. SQL: `supabase/binance_usdt.sql`. Config: Panel → Ajustes → Binance (Pay ID + tasa Bs/USDT).

- El validador de ID (/api/juego?juego=X&accion=verificar) responde { valid, player_name } SIN campo "verificado". Comprobar d.valid === true (exito) / d.valid === false (ID invalido); cualquier otra cosa = servicio no disponible. Asumir d.verificado hacia fallar el verify en la pagina USDT (2026-12-09).
- Cloudflare puede servir HTML viejo de public/usdt.html tras un despliegue; para probar en vivo anadir un query unico (&cb=timestamp) o recargar sin cache. Los JS ya usan ?v=N.

- Cloudflare guarda el 404 de imagenes que se pidieron ANTES de existir/commitearse (paso con tik_tok.png y img/productos/tik tok/tarjeta.png). Al agregar assets nuevos, usar ?v=1 en el src (logo CONFIG y imagen de catalogoPublico) para romper el 404 cacheado; si no, naturalWidth=0 aunque el archivo ya exista.

- ReferenceError 'pedidoId is not defined' en centralone-nuevos (nota de Central One) rompia TODAS las tiendas de ese modulo tras tomar el pago: el catch mostraba "pago protegido" y dejaba el pago en_proceso. Usar idPedido. Ademas el catch protegia con la referencia de 5 digitos (no coincide con pagos.referencia): usar pago.referencia completa (pedidoIncierto.referenciaCompleta).
- recargas tiene check recargas_juego_check: al agregar juegos (robloxid, tiktok) hay que ampliarlo o el insert del historial falla 23514 y la recarga cae al catch. Igual que precios_juego_check.
- Para probar flujos de compra sin gastar dinero real: insertar pagos sinteticos (referencia 999000%, monto 1) y probar el camino de pago insuficiente; limpiar pagos/pagos_por_completar(referencias)/recargas despues. NUNCA probar productos de CODIGO con monto suficiente: compraria de verdad en Central One.

- El listado /orders de Central One NO trae idempotency_key: trae reseller_note (nuestra nota "Level Up <idPedido>"). Para buscar un pedido por idPedido, comparar reseller_note. La paginacion va en d.pagination.
- Los pedidos de CODIGO de centralone-nuevos (tiktok etc.) deben rutearse en centralone-webhook por PEDIDO_NUEVO_CODIGO (ngc-<codigo>-<uuid>): si el prefijo del juego no esta en el regex, el aviso cae al camino directo y marca completado SIN guardar codigo. Agregar el prefijo al crear tiendas nuevas de codigo.
- centralone-nuevos debe guardar recargas.codigo al entregar un codigo en pantalla (antes solo lo mandaba al navegador; si el cliente no lo veia, se perdia).
- Tras comprar, la pagina debe hacer scroll al resultado y dejar el boton bloqueado (compraTerminada); si no, el cliente cree que "no pasa nada" y puede reintentar la misma referencia.

- gemini-2.5-flash retirado para cuentas nuevas (404 "no longer available to new users"): el chat de soporte caia a respuestas de respaldo. Default ahora gemini-3.5-flash-lite (override GEMINI_MODEL). Revisar logs de ia-soporte si el chat vuelve a sonar "generico".
- Auditoria final 2026-12-10: pagos en_proceso 0; verificados viejos 0; en_revision solo historicos (>24h); completado-sin-codigo solo 1 pedido roblox del 02-dic (anterior a los arreglos, codigo se entrego en pantalla entonces); binance_intentos pendientes vencidos marcados vencida. Filas sinteticas de prueba (999000%) eliminadas de pagos/solicitudes/por_completar/recargas.

## 26. `leer` no importada en centralone-webhook.js y esperas.js (corregido 2026-12-11)

**Síntoma**: cuando Central One notificaba un pedido fallido, `anotarMotivo` lanzaba `ReferenceError: leer is not defined`; el `.catch()` del `waitUntil` lo silenciaba y `motivo_fallo` nunca llegaba al historial del cliente. En esperas.js, al verificar una orden incierta de stock limitado la misma excepción salía del `catch` exterior y abortaba toda la ronda de revisión de esperas.
**Causa**: `leer` (consulta con filtro de objeto) no estaba en el `import` de `supabase.js` en esos dos archivos; solo estaba `leerDonde` (filtro PostgREST en texto).
**Regla**: al copiar un bloque de historial.js o de otro módulo que llame a `leer(tabla, {campo:valor}, columnas)`, verificar que `leer` esté en los imports del destino. `node --check` no detecta imports faltantes (solo sintaxis): usar el script de cruce de imports del QUICK_START antes de desplegar.

## 27. TikTok: el código se entregaba en pantalla pero se perdía en la base (corregido 2026-12-11)

**Síntoma**: clientes de TikTok (y potencialmente robloxid) recargaban y "no les daba el código": no aparecía en su perfil ni en ningún listado; el dueño no sabía qué código enviar por WhatsApp.
**Causas** (dos, en `api/_lib/historial.js`):
1. `JUEGOS_CENTRALONE_NUEVOS` no incluía `tiktok` ni `robloxid`: `guardarFila` guardaba `codigo` solo para roblox/giftcards/las 8 tiendas viejas. El `actualizar('recargas', {codigo})` de centralone-nuevos.js no sirve en la compra normal porque la fila se crea DESPUÉS de responder (waitUntil): actualizaba 0 filas.
2. `guardarFila` escribía SIEMPRE la columna `codigo` (null si no había): el upsert tardío BORRABA un código que el webhook (`avisoRoblox`, camino 202) ya había guardado.
**Regla**: tienda nueva de centralone-nuevos → agregar su clave a `JUEGOS_CENTRALONE_NUEVOS` de historial.js (afecta también a `cuentaVisible`). Y en upserts posteriores a la respuesta, NUNCA incluir con null una columna que otro camino (webhook) puede haber llenado primero: incluirla solo cuando hay valor.
**Recuperar los perdidos**: panel → Día a día → **Códigos** (supabase/codigos-entregados.sql) → "🔎 Buscar código" (`/api/juego?accion=codigo_buscar`, api/_lib/codigo-buscar.js: busca el pedido en Central One por la nota "Level Up <id>" con `pedidosDe` de revision.js, lee el código y lo guarda en `recargas.codigo`; el cliente lo ve en su perfil). La pestaña lista el código completo, la referencia COMPLETA del pago (tabla `pagos` por id_pedido), los últimos 5 del cliente, correo/WhatsApp y botón de WhatsApp con el mensaje listo.

## 28. Tiendas nuevas que procesan sin confirmación ni pantalla de carga (corregido 2026-12-13)

**Síntoma**: TikTok y otras tiendas adicionales parecían procesar de golpe; el mensaje de espera quedaba fuera de pantalla y solo Roblox mostraba "Verificando pago y conectando a bóveda...". En las manuales, un error podía dejar "Enviar pedido" deshabilitado hasta volver a abrir la cuenta.

**Causa**: el overlay con `#pantallaProcesando`, `#textoContadorAnimado` y `#barraProgresoFill` estaba duplicado solo en las páginas base inline. `tiendas-adicionales.js` no lo creaba y cambiaba a la clase `.mensaje`, aunque su CSS solo conoce `.message`. El primer clic llamaba directamente a `/api/recargar`; el complemento liberaba la guarda y volvía a entrar recursivamente. Las manuales tenían otro overlay, más simple.

**Regla**: una tienda nueva de `tiendas-adicionales.js` usa SIEMPRE validación → `#modalConfirmacion` → `#pantallaProcesando` → resultado. El primer clic no crea orden; AL ABRIR el resumen congela paquete, ID, referencia, teléfono, descuento, fidelidad y archivo, y el segundo envía exactamente esa instantánea (nunca relee el fondo). Al procesar activa `cargando` antes del primer `await`, deshabilita principal/sticky/confirmar y deja `.shell` + sticky `inert` mientras haya diálogo. Códigos usan el texto de "bóveda"; recargas directas, "bloqueando referencia"; manuales, "registrando tu pedido". `compraTerminada` deja el principal bloqueado y el sticky como "VER RESULTADO". Los complementos se guardan en un Map por `paquete + id`: un token nunca se adjunta a otra selección, `complementoInvalido` borra solo esa clave y el siguiente intento vuelve a compra normal. El complemento NO vuelve a subir la captura ni libera la guarda para una llamada pública recursiva. Nunca añadir reintentos automáticos de `/api/recargar`. La ventana `.vp-fondo` de `pago-manual.js` debe seguir por encima del overlay.

**Manuales**: `modalCuenta` sigue siendo su confirmación obligatoria (credenciales y WhatsApp); no quitarla para copiar el flujo automático. Su overlay usa los mismos IDs/tarjeta de las bases y los botones se restauran solo si NO se registró el pedido. El aviso de Supercell depende de `m.id === 'supercell'`, no de cualquier método sin contraseña. Como los modales usan `z-index: 20000`, `.toast-bubble` debe quedar en `30000`: si baja de eso, los errores de correo/contraseña/WhatsApp quedan ocultos detrás del modal.

**Caché y prueba**: al cambiar estos JS/CSS compartidos, subir `?v=` en las diez adicionales o las tres manuales. Probar con APIs simuladas (nunca una compra real): primer clic = 0 órdenes, doble confirmación = 1, complemento = 2 pedidos/1 subida, éxito y error restauran el estado correcto, y las 13 páginas a 360 px sin overflow ni IDs duplicados.

## 29. Retirar tiendas manuales sin borrar pedidos históricos (2026-12-13)

**Decisión del dueño**: FC Mobile, COD Mobile y Clash Royale dejan de vender recargas manuales. No se borran pedidos, pagos, tablas, perfiles, historiales ni herramientas de administración.

**Regla**: la retirada tiene tres capas: quitar tarjetas/enlaces del inicio y USDT (y sitemap), redirigir las tres URLs públicas en `vercel.json`, y responder 410 a nuevas compras. `manuales.recargar` bloquea solo si NO hay `req.idPedidoForzado`: las repeticiones internas de "Revisar pagos" para pedidos existentes deben seguir entrando. `estado`, `clave`, `precios`, `pedidos_manuales`, `admin_manual_estado` y los nombres de juegos en admin/perfil/historial se conservan.

**Binance**: NO quitar las tres entradas de `JUEGOS` en `_lib/binance.js`: `entregar()` las necesita para intentos antiguos. Solo `crearIntento` rechaza juegos de `JUEGOS_MANUALES_RETIRADOS`. Así una compra USDT anterior todavía puede completarse, pero nadie puede crear una nueva.

**Comprobación**: `POST /api/recargar?juego=<manual>` público = 410 antes de validar precio o tocar pago; `binance_crear` manual = 410 antes de reservar. La repetición administrativa con `req.idPedidoForzado` no cambia. No ejecutar compras reales para probarlo.

## 30. Unificar confirmación y loader, pero dejar errores inline y complemento con `prompt` (corregido 2026-12-14)

**Síntoma**: las adicionales ya tenían resumen y animación, pero "pago no encontrado"/"referencia repetida" seguían siendo texto fuera de pantalla; el pago insuficiente usaba un `prompt` nativo y el resultado no tenía la misma ventana de las páginas base.

**Regla**: `tiendas-adicionales.js` debe generar y conectar TODO el ciclo, no solo `#modalConfirmacion` y `#pantallaProcesando`: insuficiente con `#modalInsuficiente` + referencia propia + "COMPLETAR PAGO", error con `#modalPagoNoEncontrado` + Soporte + "ENTENDIDO", pendiente con `#modalEnProceso`, código con `#modalExitosa` + copiar + comprobante. `mostrarErrorServidor` clasifica el mensaje real sin inventar contadores; nunca mostrar HTML del servidor con `innerHTML`. Al abrir error se cierra el loader; al cerrar error se devuelve foco/botón; el sticky reabre el resultado correcto.

**Botones USDT**: el 2026-12-14 el dueño ordenó quitar los accesos visibles de Free Fire, Blood Strike, Mobile Legends e inicio. No confundir con borrar Binance: `_lib/binance.js`, configuración, pedidos e intentos antiguos se conservan. Antes de volver a mostrar un enlace a `/usdt.html`, pedir permiso explícito.

**Prueba mínima**: código + copiar + cerrar/reabrir; directo en proceso; no encontrado/repetida/usado/conexión; insuficiente con referencia mala (no crea otra orden) y buena (mismo token, una subida); diez páginas a 360 px sin IDs duplicados. Nunca usar pagos reales.

## 31. Tienda con modal de compra, pero sin vista previa ni OCR del comprobante (corregido 2026-12-14)

**Síntoma**: las adicionales mostraban solo el nombre del archivo y "(opcional)"; no aparecía la miniatura ni "Detectamos la referencia" como en Free Fire.

**Causa**: no se enlazaba `js/lector-referencia.js` y el bloque HTML no contenía `uploadPreviewImg`, `cajaIA`, `cargandoIA`, `resultadoIA` ni `refIA`. Unificar modales no unifica el comprobante.

**Regla**: toda tienda de `tiendas-adicionales.js` carga `/js/lector-referencia.js?v=3` ANTES de la tienda y tiene el bloque completo. Al elegir una imagen: crear/revocar el objectURL, mostrar miniatura + "Comprobante cargado", ocultar el drop, marcar el paso con ✓ y llamar `LectorReferencia.leer(file, [pagoBanco.telefono, pagoBanco.cedula])` (mismas exclusiones de las bases). Al detectar: escribir `refIA` + `#referencia`, mostrar `resultadoIA` y dejarla editable; volver a calcular sticky. `lecturaComprobante` evita que una lectura lenta de una foto vieja pise una nueva.

**Validación**: imagen obligatoria y de tipo `image/*` antes de `#modalConfirmacion` (máx. 4 MB); sin ella = 0 órdenes. Al comprar se conserva el mismo `FileReader` + `/api/subir-imagen` y el payload existente. No bajar la guardia ni cambiar el endpoint.

**Prueba**: motor real `extraerReferencia` devuelve los 5; miniatura con `naturalWidth > 0`; dos capturas seguidas dejan la referencia de la nueva; editarla cambia la referencia enviada; una subida por compra/complemento. No depender de Tesseract ni compras reales para la prueba de integración.

## 32. Gift Cards con stock, pero toda compra dice "agotado" (corregido 2026-12-14)

**Síntoma**: el catálogo público muestra tarjetas y Central One tiene unidades, pero toda compra responde que el paquete está agotado.

**Causas**: `datosParaPedido` solo miraba `in_stock === false` y no el conteo `available_stock`; además Gift Cards convertía CUALQUIER error (ID ausente, catálogo viejo, conexión) en `agotado: true`, ocultando el motivo real.

**Regla**: usar `tieneStockCentralOne` en `centralone.js` y en la sincronización de `precios.js`: si `available_stock` trae número, manda (>0); si no trae conteo, manda `in_stock === true`; `status=inactive` siempre bloquea (sin importar mayúsculas). La comparación de `product_id` es case-insensitive. Antes de rechazar, Gift Cards puede releer el catálogo con `frescoMs: 0` UNA vez: es una lectura idempotente, nunca un reintento de `/orders`.

**Mensajes**: `datosParaPedido` devuelve `tipo: 'no_existe' | 'sin_stock'`. Solo `sin_stock` o el rechazo `insufficient_stock` pueden producir `agotado: true`. Producto no encontrado, problema de datos o conexión = "producto no disponible ahora", nunca "agotado" automático. La liberación/protección de pagos y las Idempotency-Key no cambian.

**Prueba**: casos puros de bandera/conteo/cero/texto/inactivo, sin llamar al proveedor ni comprar. Después de desplegar, comparar `/api/juego?juego=giftcards&accion=precios` (no debe romperse) y probar UNA compra real solo con monto de prueba autorizado por el dueño; no ejecutarla desde el agente.

## 33. Recibos duplicados o enviados antes de entregar (Resend, 2026-12-14)

**Regla**: el correo se envía SOLO cuando el pedido está `completado`, nunca al pulsar comprar ni cuando Central One solo acepta (`en_camino`). Códigos inmediatos salen de `guardarFila`; entregas posteriores salen de `actualizarEstado` (webhook); complementos pasan por `completarFila` y, si cambia el ID, primero `recibo_renombrar`.

**No duplicados**: `recibo_reservar_envio` marca `procesando` de forma atómica en `recibos_email` y Resend recibe `Idempotency-Key: recibo-<idPedido>` (24 h). `concurrent_idempotent_requests` se acepta como envío en curso. No reintentar la compra para enviar correo.

**Configuración**: ejecutar `supabase/recibos_email.sql` y poner `RESEND_API_KEY` + `RESEND_FROM_EMAIL` en Vercel. El remitente debe ser de dominio verificado. Sin SQL/configuración/correo válido, se omite el envío y la compra sigue igual. Nunca escribir la llave en `public/` ni en el código.

**Validación**: `api/recargar.js` exige correo solo en compra nueva pública. Complementos usan el correo del pedido original. Las 15 tiendas incluyen `#correoCliente`; adicionales v17. La referencia se enmascara y todo dato dinámico se escapa en HTML. El fallo de correo nunca bloquea pedido, historial ni webhook.

## 34. Mismo sufijo usado, pero es un pago nuevo (corregido 2026-12-14)

**Síntoma**: un pago nuevo comparte los últimos 5 con uno usado hace 2+ días y la página/revisión lo rechaza como si fuera repetido.

**Causa**: `crearSolicitud` devolvía `usado` por el sufijo antes de crear la revisión y `solicitudResolver` volvía a bloquear cualquier huella con ese sufijo, aunque el administrador tuviera la referencia completa distinta.

**Regla**: `pagos_tomar` sigue eligiendo primero un pago libre vigente con ese sufijo. Si no existe, `tomarPago` acepta `no_existe` Y `usado` como motivos para revisión manual. `crearSolicitud` permite la colisión, pero `solicitudResolver` solo bloquea por huella si NO hay referencia completa; `otroFormato` sigue rechazando la referencia EXACTA usada y exige confirmar que es distinta. Las huellas y el trigger `pagos_no_repetir_usado` no cambian: una notificación idéntica nunca vuelve a entrar.

**Seguridad**: la colisión nunca se entrega sola por la página: queda pendiente para el administrador. Recarga rápida y los caminos sin revisión conservan el rechazo por sufijo usado. No reabrir tiendas manuales retiradas.

**Prueba**: simular `pagos_tomar` → usado sin fila libre: debe crear solicitud y responder `por_aprobar`, sin llamadas reales. Verificar también la condición `usado && !escrita` en la aprobación.

## 35. Retirar iTunes / App Store del catálogo (2026-12-15)

**Decisión del dueño**: iTunes / App Store & iTunes no se vende más en Gift Cards, ni en el catálogo, API pública ni USDT.

**Regla**: `catalogo-filtros.js` (`paqueteRetirado`) filtra por juego+texto/sección. `giftcards.precios` y `catalogoGiftcards` lo excluyen también del listado de secciones; `recargar` nuevo responde 410; `binance_crear` lo bloquea antes de autenticar o consultar precios. No se cambia `precios_de` ni `completarCompra`: los pedidos antiguos y pagos por completar siguen su entrega normal. Historial y panel permanecen.

## 36. Referencias de 6 dígitos y colisiones (2026-12-15)

**Decisión del dueño**: los pagos ahora se escriben con los últimos 6 dígitos. Si esos 6 ya están usados, no se suelta; si son distintos, se permite aprobar.

**Regla**: los campos públicos, `api/recargar` y juegos exigen 6. `pagos_tomar` acepta 5 o 6 para compatibilidad y usa `right(referencia, length(p_ultimos5))`, no un 5 fijo. `pagos_solicitudes.ultimos5` acepta 5/6 para conservar pendientes antiguos. `otroFormato` y `pagos_no_repetir_usado` siguen bloqueando la referencia EXACTA ya usada. Índices nuevos: `pagos` y `pagos_usados` por `right(referencia, 6)`; ruleta por `right(referencia, 6)`.

**Checkout/OCR**: `inputReferencia` y `referencia` tienen maxlength 6; `lector-referencia.js` v4 devuelve los últimos 6. `historial` ya guardaba 6, así que coincide con ruleta, recibos y consulta de pedidos. Barrido final (870754a): todos los textos visibles, placeholders ("Ej. 123456"), burbujas del chat de compra, mensajes 400 de `api/_lib/juegos/*`, `motor-pagos` e `ia-soporte` dicen 6. Caché: `tiendas-adicionales.js?v=19`, `soporte-chat.js?v=15`, `tienda-manual.js?v=6`. Apps Script legacy (`recargas/roblox/ruleta/manuales/mobilelegends/bloodstrike.gs`) acepta 5 o 6 y compara con `slice(-ultimos5.length)`: los pedidos antiguos siguen pudiendo completarse por macro.

**Colisión**: `tomarPago` deja `usado` para revisión manual; `solicitudResolver` solo bloquea por huella si falta la referencia completa. Con ella, si los 6 no coinciden con una huella usada, se puede aprobar. La referencia idéntica nunca se suelta.

**Despliegue SQL**: ejecutar en orden `pagos.sql`, `pagos-manual.sql`, `pagos_solo_hoy.sql`, `ruleta.sql`, `operaciones_admin.sql` y `soporte_asistente.sql`. Son reemplazos idempotentes de funciones/índices, no borran pedidos. OJO (423b1b4): `create table if not exists` NO actualiza el CHECK de una tabla existente, igual que los índices: `pagos-manual.sql` y `soporte_asistente.sql` ahora hacen `drop constraint if exists ..._ultimos5_check` + `add constraint ... '^\d{5,6}$'`. Si el error "Referencia no encontrada" seguía con el interruptor encendido, era el check viejo de `pagos_solicitudes` rechazando el INSERT de 6 → re-ejecutar esos SQL. También se corrigieron comparaciones con alias (`right(u.referencia, 5)`) en `pagos_solo_hoy.sql`, `ruleta.sql` y `vigilante.sql` que el replaceAll de `right(referencia, 5)` no tocó.

**Prueba**: `extraerReferencia('008188439431')` → `439431`; colisión `pagos_tomar` → usado crea revisión; maxlength 6 en las 15 tiendas; `node --check` de todos los endpoints. No probar compras reales.
