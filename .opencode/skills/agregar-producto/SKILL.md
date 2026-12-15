# Skill: Agregar Producto a Level Up

Skill para crear un nuevo producto (juego, app o servicio) en **levelupstore.online** de principio a fin.
Ejecuta los 5 pasos en orden sin pedir confirmación intermedia salvo en la etapa de SQL (que puede requerir MCP activo).

---

## Información del proyecto

**Stack**: Node.js serverless en `api/`, frontend estático en `public/`, Supabase (pagos + precios + historial), Central One (proveedor de recargas), Vercel (hosting).

**Regla visual obligatoria**: antes de tocar cualquier archivo de `public/` leer `.claude/UI_RULES.md`.
No hay Tailwind. Las fuentes son Montserrat (títulos) + Poppins (cuerpo), ya cargadas.

---

## Dos tipos de producto

### Tipo A — Central One directo (la mayoría)
Juegos como TikTok, PUBG Mobile, Honor of Kings, Farlight, etc.
- Ruta del módulo: `api/_lib/juegos/centralone-nuevos.js`
- Siguen el patrón completo de los 5 pasos.

### Tipo B — Manual con cuenta (FC Mobile, COD Mobile, Clash Royale)
El administrador entrega la recarga. Módulo compartido: `api/_lib/juegos/manuales.js`.
- Pasos 1-3 iguales; paso 4 y 5 se simplifican (precio a mano, sin `producto` de Central One).

---

## PASO 1 — Assets: logo + imágenes de producto

### 1a. Logo del catálogo (obligatorio)

**Destino**: `public/img/juegos/emblema-<clave>.webp`

La `<clave>` es el identificador en minúsculas sin espacios ni guiones largos (ej. `netflix`, `spotify`, `valorant`).

**Proceso**:
1. Usar Playwright para abrir la página oficial o press-kit del juego/servicio y descargar la imagen del logo en la resolución más alta disponible.
2. Convertir y redimensionar a **512×512 px, formato WebP, calidad 82** con Node.js + Sharp:

```js
// scripts/optimizar-logo.mjs  (ejecutar con: node scripts/optimizar-logo.mjs)
import sharp from 'sharp';
await sharp('descargado.png')
  .resize(512, 512, { fit: 'cover', position: 'centre' })
  .webp({ quality: 82 })
  .toFile('public/img/juegos/emblema-<clave>.webp');
```

Si Sharp no está instalado: `npm install sharp --save-dev` (solo desarrollo, no afecta el bundle de Vercel).

**Restricción de Cloudflare**: nunca referenciar la imagen en HTML antes de que esté commiteada. Si ya ocurrió un 404, cambiar el `?v=N` en el `src`.

### 1b. Imágenes de paquetes (tiendas de tipo A con arte)

**Destino**: `public/img/productos/<carpeta>/`

La `<carpeta>` coincide con el campo `carpeta` del CONFIG en `centralone-nuevos.js` (ej. `tik tok`, `pugb`, `moster hunter`; mantener el nombre que usa el código).

Formato: `.png` o `.webp`, relación 16:9 o cuadrada, máx. 300 KB cada una.
Si el juego no tiene arte propio (como `honorofkings` o `marvelrivals`), el campo `carpeta` se omite del CONFIG y la tarjeta se muestra sin imagen de paquete.

---

## PASO 2 — Identidad visual

### 2a. Acento en `css/catalogo.css`

Añadir al bloque "Acentos por juego" (líneas 108-125):

```css
.card--<clave> { --card-accent: #RRGGBB; --card-accent-rgb: R, G, B; }
```

**Criterio de color**: el color dominante del logo oficial.
Referencia de acentos existentes para consistencia:

| Juego              | Acento            | RGB              |
|--------------------|-------------------|------------------|
| Free Fire          | `#ff9900`         | 255, 153, 0      |
| Blood Strike       | `#ff2424`         | 255, 36, 36      |
| Roblox             | `#0066ff`         | 0, 102, 255      |
| TikTok             | `#fe2c55`         | 254, 44, 85      |
| Mobile Legends     | `#f5b800`         | 245, 184, 0      |
| FC Mobile          | `#00e676`         | 0, 230, 118      |
| Clash Royale       | `#e040fb`         | 224, 64, 251     |
| Marvel Rivals      | `#ef4455`         | 239, 68, 85      |

**Regla de contraste**: el acento debe ser legible sobre `--bg-deep` (#0b1120). Si el color oficial es demasiado oscuro, aclarar hasta pasar WCAG AA (4.5:1).

### 2b. Variables de acento en la página de tienda

En el `<style>` del `<head>` de la página HTML (ver sección del paso 3), definir:

```css
:root {
  --game-accent:      #RRGGBB;
  --game-accent-rgb:  R, G, B;
  --game-text:        #RRGGBB;   /* versión más clara para textos destacados */
  --game-rgb:         R, G, B;   /* alias de accent-rgb para tiendas-adicionales.css */
  --game-gradient:    linear-gradient(135deg, #color1, #color2);
  --on-game:          #0b1120;   /* o #ffffff si el gradiente es oscuro */
  --on-game-cta:      var(--on-game);
}
```

### 2c. Tarjeta en `index.html`

Localizar el `<div class="grid-container">` dentro del bloque `.catalogo-shell` y añadir la tarjeta en la posición correcta (orden alfabético o por popularidad):

```html
<a href="/<clave>.html" class="card card--<clave>" aria-label="<Nombre completo>">
  <div class="img-container">
    <img src="/img/juegos/emblema-<clave>.webp?v=1"
         alt="Logo de <Nombre completo>"
         loading="lazy"
         width="512" height="512">
  </div>
  <h3><Nombre completo></h3>
</a>
```

**Escalonado de animación**: si el grid supera 17 tarjetas, añadir una línea más al bloque de `nth-child` en `catalogo.css`:
```css
.card:nth-child(18) { animation-delay: 0.72s; }
```

---

## PASO 3 — Página HTML de la tienda

### Tipo A (Central One directo)

Copiar `public/tiktok.html` como base y adaptar:

```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <!-- Modo ligero (copiar bloque idéntico de tiktok.html) -->
  <script>/* ... bloque ligero ... */</script>
  <title><Nombre> · Level Up</title>
  <meta name="description" content="Recarga <moneda> de <Nombre> en Level Up. Entrega automática.">
  <meta name="theme-color" content="#0b1120">
  <link rel="canonical" href="https://www.levelupstore.online/<clave>.html">
  <meta property="og:image" content="https://www.levelupstore.online/img/juegos/emblema-<clave>.webp">

  <!-- Fuentes + hojas compartidas (copiar bloque idéntico de tiktok.html) -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800;900&family=Poppins:wght@400;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/tiendas-adicionales.css?v=7">
  <link rel="stylesheet" href="/css/mis-recargas.css?v=1">
  <link rel="stylesheet" href="/css/pie-legal.css">
  <link rel="stylesheet" href="/css/descuento.css">
  <link rel="stylesheet" href="/css/fidelidad.css?v=1">
  <link rel="stylesheet" href="/css/fichas-tienda.css?v=1">
  <link rel="stylesheet" href="/css/sesion.css?v=1">
  <link rel="stylesheet" href="/css/canal.css?v=1">
  <link rel="stylesheet" href="/css/soporte-chat.css?v=11">
  <script src="/js/mantenimiento.js?v=1" async></script>
  <script src="/js/sesion.js?v=6" defer></script>
  <script src="/js/fidelidad.js?v=5" defer></script>
  <script src="/js/fichas-tienda.js?v=3" defer></script>
  <script src="/js/descuento.js" defer></script>
  <script src="/js/datos-pago.js?v=7" defer></script>
  <script src="/js/pago-manual.js?v=14" defer></script>
  <script src="/js/mis-recargas.js?v=2" defer></script>
  <script src="/js/soporte-chat.js?v=14" defer></script>
  <script src="/js/whatsapp-cliente.js?v=2" defer></script>
  <script src="/js/canal.js?v=2" defer></script>
  <script src="/js/version-nueva.js?v=2" defer></script>
  <script src="/js/aviso-juego.js?v=2" data-juego="<clave>" defer></script>
  <script src="/js/lector-referencia.js?v=4" defer></script>
  <script src="/js/tiendas-adicionales.js?v=18" defer></script>

  <style>
    /* Variables de acento del juego */
    :root {
      --game-accent:     #RRGGBB;
      --game-accent-rgb: R, G, B;
      --game-text:       #RRGGBB;
      --game-rgb:        R, G, B;
      --game-gradient:   linear-gradient(135deg, #color1, #color2);
      --on-game:         #0b1120;
      --on-game-cta:     var(--on-game);
      --hero-overlay:    rgba(11, 17, 32, .47);
      --surface:         rgba(15, 23, 42, .6);
      --border-glass:    rgba(148, 163, 184, .15);
      --text-main:       #f1f5f9;
      --text-muted:      #94a3b8;
      --glass-blur:      12px;
      --shadow-lg:       0 10px 15px -3px rgba(0,0,0,.4), 0 4px 6px -4px rgba(0,0,0,.4);
      --shadow-glow:     0 10px 25px -5px rgba(R, G, B, .2);
    }
    /* Estilos específicos del producto (si aplica: modal de advertencia para TikTok,
       instrucciones de canje, etc.). Nunca recrear lo que ya resuelve tiendas-adicionales.css */
  </style>
</head>
<body class="pagina-juego" data-juego="<clave>">
  <div class="shell"><main class="panel">
    <nav class="topbar">
      <a href="/index.html" class="btn-back">◀ Volver al Inicio</a>
      <a href="/perfil.html" data-sesion class="sesion-boton">Entrar</a>
    </nav>

    <!-- Hero con logo del juego -->
    <header class="hero juego-hero" id="arteJuego">
      <div class="hero-copy">
        <p class="kicker" id="nombreJuego"><NOMBRE EN MAYÚSCULAS></p>
        <h1 id="tituloJuego"><Nombre></h1>
        <p id="subtituloJuego"><Descripción breve de lo que se vende></p>
      </div>
      <img class="hero-logo" id="logoJuego" alt="">
    </header>

    <!-- Fila de garantías -->
    <div class="trust-row">
      <span>⚡ Entrega automática</span>
      <span>🔒 Pago verificado</span>
      <span>💬 Soporte en la página</span>
    </div>

    <!-- Stepper de progreso -->
    <ol class="stepper" id="stepper" aria-label="Progreso de tu recarga">
      <li class="stepper-item active" data-step="paquete">
        <span class="stepper-dot">1</span>
        <span class="stepper-label">Paquete</span>
      </li>
      <li class="stepper-item" data-step="pago">
        <span class="stepper-dot">2</span>
        <span class="stepper-label">Pago</span>
      </li>
      <li class="stepper-item" data-step="confirmar">
        <span class="stepper-dot">3</span>
        <span class="stepper-label">Confirmar</span>
      </li>
    </ol>

    <!-- Premio de cliente fiel -->
    <div id="fidelidadEstado" class="fidelidad" hidden></div>

    <!-- Paso 1: ID del jugador (oculto si requiereId = false) -->
    <section class="account-step" id="accountSection" hidden>
      <h2 class="step-title" id="stepTitleId">
        <span class="step-num">1</span> INGRESA TU ID DE JUGADOR
      </h2>
      <div id="grupoId" hidden>
        <label class="field" for="idJugador">
          ID del jugador
          <input class="input" id="idJugador" maxlength="40"
                 autocomplete="off" autocapitalize="none" spellcheck="false"
                 placeholder="Escribe tu ID">
        </label>
        <p class="note" id="notaValidacion"></p>
        <p class="warn" id="avisoId" hidden>
          No podemos confirmar si este ID existe. Revísalo cuidadosamente.
        </p>
        <label class="checkline" id="confirmoId" hidden>
          <input type="checkbox" id="confirmoIdCheck">
          <span id="confirmoIdTexto"></span>
        </label>
        <button class="btn-verify" id="verificarId" type="button">CONFIRMAR ID</button>
        <p class="id-status" id="idStatus" role="status" aria-live="polite"></p>
      </div>
    </section>

    <!-- El resto del flujo (paquetes, pago, confirmación, resultado)
         lo inyecta tiendas-adicionales.js automáticamente al leer
         data-juego="<clave>" del body. Copiar de tiktok.html también el campo
         correoCliente (correo para el recibo) y el bloque completo de comprobante/OCR. -->

  </main></div>

  <!-- Pie legal compartido -->
  <div id="pie-legal-container"></div>
  <script>
    fetch('/privacidad.html').then(r=>r.text()).then(h=>{
      const m=h.match(/<footer[^>]*>([\s\S]*?)<\/footer>/i);
      if(m) document.getElementById('pie-legal-container').innerHTML=m[0];
    }).catch(()=>{});
  </script>
</body>
</html>
```

**Para juegos con zona/servidor** (como Mobile Legends), agregar el campo `zona` siguiendo `mobilelegends.html`.
**Para juegos con advertencia especial** (como TikTok con VPN), agregar el modal de advertencia del `tiktok.html`.

---

## PASO 4 — Backend y base de datos

### 4a. Registrar en `api/_lib/juegos/index.js`

Añadir la nueva clave al objeto `JUEGOS`:

```js
// Para juego de Central One directo:
<clave>: () => import('./centralone-nuevos.js'),

// Para tienda manual:
<clave>: () => import('./manuales.js'),
```

**Límite de Vercel Hobby**: `api/` acepta máximo 12 archivos. Los módulos nuevos siempre van como entradas de `index.js`, **nunca como `api/<nuevo>.js`**.

### 4b. Añadir al CONFIG de `api/_lib/juegos/centralone-nuevos.js`

Dentro del objeto `CONFIG` (línea ~17), añadir la entrada del nuevo juego. Referencia completa de campos:

```js
<clave>: {
  nombre:   '<Nombre comercial>',   // ej. 'Spotify', 'Netflix'
  codigo:   '<cod>',                // 2-5 letras, único; prefija el idempotency_key ('ng-<cod>-<uuid>')
  familia:  /<regex que coincide con product_family_name en Central One>/i,
  carpeta:  '<nombre de la carpeta en public/img/productos/>',  // omitir si no hay arte de paquetes
  region:   /^(GLOBAL|US|LATAM|ID)$/i,  // omitir si acepta cualquier región
  validaId: true,    // true = verifica el ID con Central One antes de cobrar; omitir o false si no aplica
  imagen:   (n) => /patron del nombre del paquete/i.test(n) ? 'nombre-imagen.png' : '',
                     // función que mapea el nombre del paquete a su imagen; '' = sin imagen
},
```

**Regla del `codigo`**: el webhook de Central One reconoce el tipo de pedido por el prefijo del `idempotency_key`:
- Recarga directa: `ng-<cod>-<uuid>` → capturado por `PEDIDO_NUEVO`
- Producto con código (gift card): `ngc-<cod>-<uuid>` → capturado por `PEDIDO_NUEVO_CODIGO`

Si el nuevo producto **entrega un código digital** (tipo gift card), actualizar el regex `PEDIDO_NUEVO_CODIGO` en `api/centralone-webhook.js`:

```js
// Línea ~165 de centralone-webhook.js — añadir el nuevo código entre los existentes:
const PEDIDO_NUEVO_CODIGO = /^ngc-(?:pubg|hok|tt|<cod>)-([0-9a-f-]{36})$/i;
```

Si es recarga directa, actualizar `PEDIDO_NUEVO`:

```js
const PEDIDO_NUEVO = /^ng-(?:ab|abi|pubg|hok|mho|far|mr|lords|rbxid|tt|<cod>)-([0-9a-f-]{36})$/i;
```

### 4c. Supabase: migración SQL

Crear `supabase/<clave>.sql` con el siguiente contenido y ejecutarlo en Supabase → SQL Editor:

```sql
-- Habilita la tienda de <Nombre> en Level Up.
-- Correr DESPUÉS de precios.sql y juegos_centralone_nuevos.sql.

-- 1. Ampliar el CHECK de juegos en las tablas críticas
alter table public.precios drop constraint if exists precios_juego_check;
alter table public.precios add constraint precios_juego_check
  check (juego in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'fcmobile', 'codmobile',
    'clashroyale', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile',
    '<clave>'  -- NUEVO
  ));

alter table public.recargas drop constraint if exists recargas_juego_check;
alter table public.recargas add constraint recargas_juego_check
  check (juego in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'fcmobile', 'codmobile',
    'clashroyale', 'giftcards', 'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile',
    'honorofkings', 'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile',
    '<clave>'  -- NUEVO
  ));

-- 2. Fichas del minijuego: incluir el nuevo juego
create or replace function public.juego_fichas_por_recarga()
returns trigger language plpgsql security definer set search_path = public
as $$
declare v_fichas integer; v_manual integer; v_filas integer;
begin
  if new.usuario is null or new.juego not in (
    'freefire', 'bloodstrike', 'mobilelegends', 'roblox', 'giftcards',
    'arenabreakout', 'arenabreakoutinfinite', 'pubgmobile', 'honorofkings',
    'monsterhunteroutlanders', 'farlight', 'marvelrivals', 'lordsmobile',
    '<clave>'  -- NUEVO
  ) then return new; end if;
  -- (copiar el resto del cuerpo desde juegos_centralone_nuevos.sql sin cambios)
  return new;
end; $$;
revoke execute on function public.juego_fichas_por_recarga() from public, anon, authenticated;

-- 3. Paquetes iniciales (un INSERT por cada paquete; usar ON CONFLICT para idempotencia)
-- El product_id viene del catálogo de Central One (Panel → Precios → Traer productos)
-- Si todavía no se tienen los UUIDs, insertar con producto=null y precio_manual:
insert into public.precios (juego, paquete, producto, cantidad, precio_manual, orden, activo)
values ('<clave>', '<Nombre del paquete 1>', '<uuid-o-null>', 1, null, 1, true)
on conflict (juego, paquete) do nothing;

-- Repetir para cada paquete...
```

**Regla de COMMON_MISTAKES #19**: si el nuevo juego debe acreditar fichas del minijuego, actualizar también el array dentro de `fichas_por_paquete()` (mismo archivo SQL de referencia).

**Regla de COMMON_MISTAKES (recargas_juego_check)**: si los checks no se actualizan, el INSERT del historial fallará con código 23514 y la recarga caerá al catch sin registrarse en el perfil del cliente.

### 4d. Binance USDT (si aplica)

Si el nuevo producto puede comprarse con USDT, añadir su entrada al objeto `JUEGOS` en `api/_lib/binance.js`:

```js
<clave>: { nombre: '<Nombre>', auto: true, llave: () => process.env.<llave_centralone>, idRegex: /^[A-Za-z0-9._-]{3,40}$/ },
```

---

## PASO 5 — Verificación

### 5a. Sintaxis

```powershell
# Verifica los 56 archivos JS del servidor (ninguno debe fallar)
Get-ChildItem -Recurse -Path api -Filter "*.js" |
  ForEach-Object { node --check $_.FullName 2>&1 } |
  Where-Object { $_ -match "Error" }
```

### 5b. Imports de Supabase

Después de editar `centralone-webhook.js` o `esperas.js`, verificar que toda función de `supabase.js` usada está en su import (el bug #26 de COMMON_MISTAKES: `leer` invisible para el syntax checker):

```powershell
$fns = @("leer","leerDonde","guardar","actualizar","borrar","rpc","usuarioDelToken","esAdminToken","supabaseActivo")
Get-ChildItem -Recurse -Path api -Filter "*.js" | ForEach-Object {
  $c = Get-Content $_.FullName -Raw
  if ($c -notmatch "from '.*supabase\.js'") { return }
  if ($c -match "import\s*\{([^}]+)\}\s*from\s*'[^']*supabase\.js'") {
    $imp = $matches[1] -split "," | ForEach-Object { $_.Trim() }
    foreach ($fn in $fns) {
      if ($imp -notcontains $fn -and $c -match "(?<![a-zA-Z_$])$fn\s*\(") {
        "$($_.Name): usa '$fn' sin importarlo"
      }
    }
  }
}
```

### 5c. Playwright: imagen y hover

```js
// scripts/verificar-producto.mjs
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage();

// 1. Verificar que la tarjeta del catálogo carga sin imagen rota
await page.goto('http://localhost:3000/index.html');
const img = page.locator('.card--<clave> img');
await img.waitFor();
const naturalWidth = await img.evaluate(el => el.naturalWidth);
console.assert(naturalWidth > 0, '❌ Imagen del catálogo no cargó');

// 2. Verificar errores de consola
const errores = [];
page.on('console', msg => { if (msg.type() === 'error') errores.push(msg.text()); });
await page.goto('http://localhost:3000/<clave>.html');
await page.waitForLoadState('networkidle');
console.assert(errores.length === 0, '❌ Errores en consola:', errores);

// 3. Verificar que el hover del acento funciona (sin modo ligero)
await page.goto('http://localhost:3000/index.html');
const card = page.locator('.card--<clave>');
await card.hover();
const boxShadow = await card.evaluate(el => getComputedStyle(el).boxShadow);
console.assert(boxShadow !== 'none', '❌ Hover sin sombra de acento');

await browser.close();
console.log('✅ Verificación completada');
```

Ejecutar con: `node scripts/verificar-producto.mjs` (requiere `npx vercel dev` corriendo).

### 5d. Checklist final antes del commit

- [ ] `public/img/juegos/emblema-<clave>.webp` existe y pesa < 60 KB
- [ ] `.card--<clave>` en `css/catalogo.css` con acento y RGB
- [ ] Tarjeta `<a class="card card--<clave>">` en `index.html`
- [ ] `public/<clave>.html` con `data-juego="<clave>"` en el body
- [ ] Entrada en `api/_lib/juegos/index.js`
- [ ] Entrada en `CONFIG` de `api/_lib/juegos/centralone-nuevos.js`
- [ ] Regex `PEDIDO_NUEVO` o `PEDIDO_NUEVO_CODIGO` actualizado en `centralone-webhook.js`
- [ ] SQL ejecutado en Supabase (constraints + trigger + inserts iniciales)
- [ ] Sintaxis JS: todos los archivos pasan `node --check`
- [ ] Imports de supabase.js: script de cruce sin hallazgos
- [ ] `?v=1` en el `src` de la imagen nueva (Cloudflare no cachea 404 anticipados)
- [ ] `vercel.json` no modificado (no se necesita ninguna ruta nueva; `api/juego.js` y `api/recargar.js` enrutan todo)

---

## Referencia rápida de archivos por toque

| Archivo | Qué se hace |
|---|---|
| `public/img/juegos/emblema-<clave>.webp` | Logo 512×512 optimizado |
| `public/img/productos/<carpeta>/` | Arte de paquetes (si aplica) |
| `public/css/catalogo.css` | `.card--<clave>` con acento y RGB |
| `public/index.html` | Tarjeta en el grid del catálogo |
| `public/<clave>.html` | Página completa de la tienda |
| `api/_lib/juegos/index.js` | Entrada de carga dinámica del módulo |
| `api/_lib/juegos/centralone-nuevos.js` | CONFIG con familia, código, carpeta e imagen |
| `api/centralone-webhook.js` | Regex `PEDIDO_NUEVO` o `PEDIDO_NUEVO_CODIGO` |
| `api/_lib/binance.js` | Entrada en JUEGOS (si acepta USDT) |
| `supabase/<clave>.sql` | Constraints, trigger de fichas, paquetes iniciales |

---

## Errores conocidos que evitar

- **No crear `api/<clave>.js`**: el plan Hobby de Vercel acepta máximo 12 funciones. Siempre extender `index.js`.
- **No omitir el update del CHECK**: `recargas_juego_check` y `precios_juego_check` deben incluir la nueva clave o los inserts del historial fallan con `23514`.
- **No referenciar la imagen antes del commit**: Cloudflare guarda el 404 durante 24 h. Commitear la imagen y el HTML en el mismo push.
- **No olvidar el PEDIDO_NUEVO regex**: si el webhook no reconoce el prefijo del nuevo `codigo`, el aviso de Central One marca el pedido `completado` sin guardar el código ni actualizar el estado (bug documentado en COMMON_MISTAKES #20).
- **No importar `leer` sin declararlo**: bug #26 — node --check no lo detecta; usar el script de cruce de imports del paso 5b.

---

*Skill creada: 2026-12-11. Refleja el estado del commit ed8b9cf.*
