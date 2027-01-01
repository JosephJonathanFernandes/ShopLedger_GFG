# ShopLedger — Agent Instructions

Node.js (≥18) + Express 5 point-of-sale: billing, GST invoicing, inventory,
Khata credit, suppliers, shifts, loyalty points, and a local agent with
automations. Single app, no monorepo, no build step. CommonJS throughout
(`var`, `require`, `exports`), two-space indent, single quotes, semicolons.

## Commands (exact)

- Install: `npm ci` (or `npm install`)
- Start: `npm start` (`node server.js`, port 3000 or `$PORT`) · Docker: `docker build -t shopledger .`
- Test: `npm test` (= `node --test`, built-in `node:test`)
- One test file: `node --test test/agent.test.js`
- Syntax gate: `npm run check` (all JS files) · Lint: `npm run lint` (ESLint 9 flat config, must be clean)
- Smoke: `npm run smoke` (`scripts/smoke.ps1`, temp DB)

CI (`.github/workflows/ci.yml`) runs check + lint + tests + smoke on Node 18/20/22. Never invent commands beyond `package.json`.

## Architecture map

- `server.js` — mounts routers, security headers, optional PIN middleware,
  optional automation scheduler (`AGENT_SCHEDULE_MS`).
- `routes/` — HTTP only, thin: `products`, `orders`, `customers`, `reports`,
  `manage` (CRUD/purchases/suppliers/shifts/held-bills/import/settings),
  `agent` (skills, automations). No calculations here.
- `lib/` — all business logic: `pricing`, `tax`, `coupons`, `inventory`,
  `ledger`, `orders`, `invoice`, `receipt`, `reports`, `manage`, `agent`,
  `automations`, `auth`, `csv`, `dates`, `store`, `seed` (starter DB copy).
- `public/` — vanilla SPA, no framework: `index.html`, `js/app.js` (single file),
  `css/style.css`, PWA `sw.js` + `manifest.webmanifest`.
- `config.js` — shop info, GST HSN slabs, default coupons (fallback only).
- `data/db.json` — persistent JSON store, gitignored. `docs/` — diagram only.

## Critical invariants (do not break)

1. **Money has one source of truth:** `lib/pricing.js#computeTotals` (coupon →
   DB coupons override config → per-line discount apportionment → HSN GST →
   CGST/SGST). `lib/invoice.js` must always match checkout totals; the
   reconciliation report depends on it. Use `round2` everywhere.
2. **Never trust client prices:** routes re-resolve product, price (incl.
   wholesale tier), stock, and coupon server-side from the DB.
3. **Paired mutations:** stock `reserve` ↔ `release`; Khata charge ↔ reverse;
   loyalty points earn ↔ claw-back, redeem ↔ refund. Cancel and restore must
   both keep stock, Khata, and points consistent. Returns credit Khata back.
4. **Dates:** stored as `DD/MM/YYYY` strings. Never compare/sort them as text —
   use `lib/dates.js#comparableKey`. Filters accept `YYYY-MM-DD` and normalize.
5. **Store:** every new collection/counter goes in `lib/store.js#ensureStructure`
   and in `lib/seed.js` if it holds starter data. Writes are atomic; do not
   bypass them. Audit meaningful mutations with `store.appendAudit`.
6. **Agent:** mutating skills (`record_expense`, `adjust_stock`,
   `record_purchase`) require explicit confirmation; read-only otherwise.
7. **Auth:** if `SHOPLEDGER_PIN` is set or DB users exist, mutating `/api/*`
   needs the `x-shop-pin` header (middleware in `server.js` via `lib/auth.js`):
   cashiers cannot do admin-only actions (settings, price/coupon edits,
   deletes, `/api/admin/*`, user creation). Admin export/backup/reset
   additionally need `SHOPLEDGER_ADMIN_KEY`.

## Environment variables

`PORT` · `SHOPLEDGER_DB` (override DB path — always use a temp file in tests)
· `SHOPLEDGER_ADMIN_KEY` · `SHOPLEDGER_PIN` · `AGENT_SCHEDULE_MS` (0 = off)
· `SHOPLEDGER_WEBHOOK_URL` (POST automation alerts there as JSON; unset = off)
· `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` (email invoices; unset = email disabled, returns 503)

## Testing & verification

- Tests live in `test/*.test.js` using `node:test` + `assert/strict` with
  in-memory `baseDb()` factories. Never run tests against real `data/db.json`.
- For HTTP changes, run the canonical smoke test `scripts/smoke.ps1`
  (temp DB, health → order → stock → cancel → analytics, auto-cleanup).
- Historical seed orders intentionally contain GST mismatches for the
  reconciliation demo — do not "fix" seed totals blindly.

## Release checklist

Bump version in **both** `package.json` and the `public/index.html` pill,
add a README section, run `npm test`, commit concisely, push `origin main`.

## Gotchas

- On some Windows setups the `npm` shim is a no-op bash script; if
  `npm install` produces no `node_modules`, invoke `npm-cli.js` from the
  Node install directory directly with `node`.
- `public/js/app.js` is one large vanilla file: reuse its `get/post/put`
  helpers, `fmtMoney`, and existing render functions before adding new ones.
