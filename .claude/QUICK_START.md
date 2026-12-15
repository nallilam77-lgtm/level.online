# Comandos rápidos

No hay `scripts` en `package.json`, ni tests ni build: los endpoints se despliegan tal cual en Vercel.

---

## Comprobar

```bash
# Sintaxis de todos los endpoints (Node 24, ESM)
for f in api/*.js api/_lib/*.js api/_lib/juegos/*.js; do node --check "$f" || echo "FALLA $f"; done
```

## Local

```bash
npm install          # dependencias: firebase-admin y @vercel/functions (waitUntil en _lib/externo.js)
npx vercel dev       # sirve public/ y api/ en local (necesita .env con las variables de .env.example)
```

## Desplegar

- **Vercel**: `git push` a `main` en `origin` (GitHub) si el repo está conectado a Vercel; si no, `npx vercel --prod`.
- **Variables de entorno**: panel de Vercel → Project Settings → Environment Variables (redesplegar tras cambiarlas).
- **Apps Script** (`apps-script/recargas.gs`): pegar en el editor y publicar como **nueva versión de la implementación existente** (ver `COMMON_MISTAKES.md` #7).
- **Recibos por Resend**: ejecutar `supabase/recibos_email.sql` una vez y agregar `RESEND_API_KEY` + `RESEND_FROM_EMAIL` (remitente de dominio verificado) en Vercel. Después, `npx vercel --prod`. La versión debe coincidir con el commit; el correo nunca debe probarse creando una compra real sin autorización del dueño.
- **Referencias de 6 dígitos**: ejecutar en orden `pagos.sql`, `pagos-manual.sql`, `pagos_solo_hoy.sql`, `ruleta.sql`, `operaciones_admin.sql` y `soporte_asistente.sql` (idempotentes, no borran pedidos). Ver COMMON_MISTAKES #36.

## Diagnóstico

- Logs de las funciones: panel de Vercel → Logs (los `console.error` llevan la fase entre corchetes, p. ej. `[2. VERIFICACIÓN DEL PAGO (Google Sheets)]`; ver `FASES` en `api/_lib/reporte.js`).
- Hoja lenta (timeouts en todas las fases): menú "🖐️ Recargas Free Fire" → 🧰 Mantenimiento → 🩺 Diagnóstico, ✂️ Quitar filas y columnas vacías y 🗄️ Archivar filas antiguas (respaldo + archivo nuevo en Drive; lo pendiente no se toca).
- Fallos de recarga: pestaña **"errores"** de Google Sheets; pines entregados: pestaña **"asignaciones_pines"**.
