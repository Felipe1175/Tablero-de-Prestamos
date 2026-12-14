# Tablero de Préstamos · FADI - UADE

Aplicación web para gestionar el préstamo de materiales **numerados** (tablas de corte, reglas metálicas, etc.) de FADI - UADE.

- **`/pedir`** – Portal del alumno (mobile-first). Elige materiales según el stock real, recibe un ticket con los números exactos asignados. `/` redirige acá.
- **`/admin`** – Panel de mostrador: métricas, préstamos activos con alertas de demora, devoluciones en 1 clic (total o por unidad), stock por unidad numerada, historial, carga manual, configuración y exportación a Excel.
- **`/imprimir-qr`** – Cartel A4 imprimible con un QR real que apunta a `/pedir`.

## Tecnologías

- React 18 + Vite (SPA), CSS propio con Plus Jakarta Sans.
- Netlify Functions en TypeScript (`.mts`) con rutas limpias bajo `/api/...`.
- Netlify Database (PostgreSQL) vía `@netlify/database`, migraciones SQL en `netlify/database/migrations/`.
- `exceljs` para el `.xlsx` y `qrcode` para el QR.
- Fechas y "Movimientos Hoy" en hora Argentina (`America/Argentina/Buenos_Aires`).

## Correr localmente

```bash
npm install
netlify dev --port 8889
```

`netlify dev` sirve la SPA, las funciones y una base de datos local. Las migraciones las aplica Netlify en cada deploy.

## Endpoints

| Método | Ruta | Descripción |
| --- | --- | --- |
| GET | `/api/public/items` | Stock disponible por material |
| GET | `/api/public/config` | URL personalizada del QR |
| POST | `/api/loans` | Crea un préstamo y asigna los números más bajos disponibles (409 si alguien se adelantó) |
| GET | `/api/admin/session` · POST `/api/admin/login` · POST `/api/admin/logout` | Sesión con PIN opcional (cookie HttpOnly firmada, 30 días) |
| GET | `/api/admin/dashboard` | Métricas, préstamos activos, stock y configuración |
| POST | `/api/admin/loans` | Carga manual eligiendo unidades |
| POST | `/api/admin/loans/:id/return` | Recibe todo el préstamo |
| POST | `/api/admin/loan-units/:id/return` | Recibe una sola unidad |
| POST | `/api/admin/items` · POST `/api/admin/items/:id/units` · DELETE `/api/admin/items/:id` | Materiales y unidades |
| PATCH/DELETE | `/api/admin/units/:id` | Mantenimiento / reactivar / eliminar unidad |
| GET | `/api/admin/history` | Últimas 150 devoluciones |
| PUT | `/api/admin/settings` | Horas de alerta, URL del QR, PIN |
| GET | `/api/admin/export[?scope=returned]` | Descarga `.xlsx` |
