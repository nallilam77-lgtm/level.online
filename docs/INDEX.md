# Índice de documentación

---

## Inicio de sesión (esencial)

- `CLAUDE.md`: contexto, rol y reglas
- `.claude/COMMON_MISTAKES.md`: errores ya cometidos (leer primero)
- `.claude/QUICK_START.md`: comprobar, ejecutar en local, desplegar, diagnosticar
- `.claude/ARCHITECTURE_MAP.md`: estructura, flujo de recarga y variables

## Referencia (cargar solo si hace falta)

- `.env.example`: cada variable de entorno y dónde se usa
- `apps-script/recargas.gs`: cabecera con instrucciones de despliegue y seguridad del Apps Script
- `api/_lib/externo.js`: regla de reintentos y presupuestos de tiempo

Notas de temas concretos: añadirlas en `docs/learnings/` y listarlas aquí.

- `docs/learnings/MACRO_BINANCE_USDT.md`: pago con Binance Pay (USDT) por monto único con céntimos
  reservados + macro de MacroDroid paso a paso (fase 1: registro; fase 2: match y recarga automática).
