# Aashirbad Suppliers — Wholesale E-commerce

Local wholesale store with guest checkout, tiered wholesale pricing, COD/advance/online payment tracks, and a full admin dashboard.

## Stack
Node.js + Express + EJS (server-rendered, preserves Odoo branding) · SQLite (dev) / Postgres/Supabase (prod) · `express-session` + `bcryptjs` + `multer` · Bootstrap 5 + Font Awesome (preserved assets)

## Run locally
```bash
npm install
cp .env.example .env   # set SESSION_SECRET, ADMIN_USERNAME/ADMIN_PASSWORD
npm start              # migrates, seeds (if empty), bootstraps admin, listens on PORT (default 3000)
```
Open `http://localhost:3000` (storefront) and `http://localhost:3000/dashboard-admin` (admin, redirected to `/dashboard-admin/login`).

### Admin bootstrap
On first run with an empty `admins` table, `src/db/bootstrap-admin.js` creates the initial admin from `ADMIN_USERNAME` / `ADMIN_PASSWORD` / `ADMIN_EMAIL` in `.env` (hash with bcrypt, never stored in frontend). Change password from `/dashboard-admin/password`.

### Forgot / Reset
`POST /dashboard-admin/forgot` generates a crypto-random token (`password_resets.expires_at` = +60m, `used=0`), emails via SMTP if `SMTP_HOST` is set, otherwise logs to console (`[EMAIL MOCK]`). Generic response avoids user enumeration.

### Lockout
After 5 failed logins `admins.locked_until = now + 60m` (persistent, survives refresh/browsers/sessions). Generic rate-limit also on `/dashboard-admin/login` (15m / 20 req). Reset automatically after expiry; admin can unlock by `UPDATE admins SET failed_attempts=0, locked_until=NULL`.

## Key routes
- `GET /`, `/shop?q=&category=&sort=&page=`, `/product/:slug` — catalogue (server pagination, 12/page)
- `GET /cart` — guest cart (session) · `POST /api/cart/{add,remove,update}` (JSON, price revalidated on checkout)
- `GET /checkout` → `POST /checkout` → `GET /checkout/review` (idempotencyKey) → `POST /checkout/confirm` — validates required fields, recalculates totals/promos/tiered prices/deliveryFee against authoritative DB, idempotent via `orders.idempotency_key`, creates `order_items` in a transaction, decrements `products.stock`, inserts `inventory_movements`.
- `GET /track?ref=AS-...&phone=...` + `POST /track/cancel` — order lookup only returns when both ref and phone match; cancellation enforces configurable window (store_settings.cancellation_window_hours).
- `/dashboard-admin` — admin dashboard (see below), all routes guarded by `requireAdmin`.

## Admin (`/dashboard-admin`, `requireAdmin` on every route)
Dashboard · Products (CRUD, publish/archive/duplicate, image upload via multer → `/uploads`, tiered prices, stock/MOQ/increment, soft-delete if `order_items` reference) · Categories (slug uniqueness, blocked delete if products exist) · Orders (list/detail with status history, status transitions via `canTransition`, admin cancel with stock restoration, payment status + txn ref, refunds `refund_records`) · Inventory (adjust, movements) · Customers (grouped by phone) · Delivery areas (`delivery_areas`) · Promotions (code, type `percent|fixed`, min value, max uses, window, `OVERRIDE` on checkout) · Content pages (slug keys: privacy/terms/shipping/cancellation/services, `<script>` stripped) · Store settings (`store_settings` key-value, e.g. `cod_enabled`, `cod_advance_*`, `cancellation_window_hours`) · Payments/Refunds overview · Audit logs · Change password.

## Database
SQLite by default (`data.db` at project root, ignored by `.gitignore`). Postgres path ready (`DB_TYPE=postgres` + `DATABASE_URL`) — queries are parameterised and use compatible SQL. Tables: `admins`, `password_resets`, `categories`, `products`, `product_images`, `tiered_prices`, `inventory_movements`, `orders`, `order_items`, `order_status_history`, `payments`/`refunds`/`refund_records`, `store_settings`, `promotions`, `content_pages`, `audit_logs`, `delivery_areas`, `login_attempts`. Migration split `src/db/migrate_part1.js` + `part2.js` via `src/db/migrate.js`; seed via `src/db/seed.js` (also auto-seeds when `products` count is 0).

## Security
`helmet` (CSP off to allow Bootstrap CDN), `express-rate-limit` (login), parameterised queries, XSS sanitisation on content pages, server-side price/qty/stock/promo revalidation (never trusts browser total), CSRF not added (session-based, sameSite=lax; consider `csurf` for forms), secure cookies (`secure` in production), `httpOnly` sessions, no secrets in frontend, `data.db` ignored.

## Tests
```bash
node --test test/helpers.test.js test/orderService.test.js  # 11 tests currently passing
```
Cart/order flows verified manually (`createOrder` → `getOrderByRef` → `customerCancel` with stock restoration; admin lockout 5× wrong → valid still blocked until reset).

## Deploy
Set `NODE_ENV=production`, `SESSION_SECRET` (≥32 random chars), `BASE_URL=https://xyz.com.np`, Postgres `DATABASE_URL` if used, SMTP creds. Run behind an HTTPS reverse proxy (e.g. nginx/caddy). `npm start` is the start command. Back up `data.db` (or Postgres). Check `.env.example`.

## Remaining / Production blockers
- **Online payment**: COD/advance/manual-txn flows are complete; no gateway (eSewa/Khalti/Stripe) is integrated — add provider + webhook verification to mark `payments` as verified.
- **Email**: reset works with any SMTP; without `SMTP_*` it logs to console only.
- **Persistence**: sessions are memory-backed (`express-session` MemoryStore) — use a persistent store (e.g. `connect-sqlite3` / `connect-pg-simple`) in production.
