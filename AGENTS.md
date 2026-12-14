# AGENTS.md

## Arquitectura
- **SPA React + Vite** (`src/`). Router mínimo por `window.location.pathname` en `src/main.tsx`: `/pedir`, `/admin`, `/imprimir-qr`. `netlify.toml` redirige `/` → `/pedir` (302) y reescribe las tres rutas a `index.html`. No hay catch-all `/*` para no tapar las funciones.
- **Netlify Functions** (`netlify/functions/*.mts`), formato moderno `Request`/`Response` con `config.path`:
  - `public-api.mts` – `/api/public/items`, `/api/public/config`, `POST /api/loans`.
  - `admin-api.mts` – router de `/api/admin/*` (excepto export). Verifica PIN/cookie antes de cada ruta protegida.
  - `admin-export.mts` – `/api/admin/export` genera `.xlsx` con exceljs (marcado como `external_node_modules`).
- **Código compartido** en `netlify/lib/shared.mts` (fuera de `netlify/functions` para que no se despliegue como función). Se importa con extensión `.mts`.
- **Base de datos**: Netlify Database (Postgres) con el driver nativo `@netlify/database` (sin Drizzle). Esquema y seed en `netlify/database/migrations/20261214150000_create-prestamos-schema.sql`. Nunca editar una migración aplicada: agregar una nueva.

## Decisiones no obvias
- Asignación atómica: `db.pool.connect()` + `BEGIN` + `SELECT ... FOR UPDATE` sobre unidades `AVAILABLE` en orden natural (`NATURAL_ORDER` en shared), se toman las más bajas. Si faltan → `ROLLBACK` + 409.
- `loan_units` guarda snapshots del nombre y número, así el historial sobrevive a la eliminación de unidades. Un préstamo pasa a `RETURNED` cuando todas sus `loan_units` tienen `returned_at`.
- Devolver solo libera unidades que estén en `LOANED` (no pisa mantenimiento).
- PIN: `settings.admin_pin` vacío = sin PIN. La cookie `fadi_admin` es `exp.hmac(exp.pin)` firmada con `settings.session_secret` (se crea sola). Cambiar el PIN invalida sesiones; al guardarlo se emite cookie para el dispositivo actual.
- "Movimientos Hoy" se calcula en SQL con el inicio del día en `America/Argentina/Buenos_Aires`. El front formatea con `Intl` en la misma zona y usa el `server_time` del dashboard para calcular demoras.
- Materiales se archivan (`is_active=false`) en vez de borrarse, por la FK de `loan_units.item_id`.

## Convenciones
- Todo el texto de UI en español argentino con voseo.
- Estilos en `src/styles.css` (azul institucional `#1E3A8A`).
- No correr builds localmente; el pipeline de Netlify valida.
