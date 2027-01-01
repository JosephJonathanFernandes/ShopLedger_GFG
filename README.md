# ShopLedger

A complete Node.js + Express point-of-sale for a kirana/wholesale shop:
inventory, HSN-wise GST invoicing (CGST/SGST), coupons, Khata credit ledger,
purchases, returns, expenses, analytics and CSV/backup exports — in a
single-page browser UI with no build step.

## Run

```bash
npm install
npm start          # http://localhost:3000  (PORT env to change)
npm test           # node --test
```

If `data/db.json` is missing it is auto-seeded with starter products,
customers and orders. Override the location with `SHOPLEDGER_DB=/path/db.json`
(useful for tests/deployments). Writes are atomic (tmp file + rename).

Set `SHOPLEDGER_ADMIN_KEY` to enable admin export/backup/reset:
`GET /api/admin/export?key=…`, `GET /api/admin/backups?key=…`, `POST /api/admin/reset?key=…`.

## Features

- **POS** — catalogue search (name/SKU/HSN, press `/`), category pills,
  quantity steppers, live price preview via `POST /api/pricing/preview`,
  coupons (SAVE10, FLAT50, WELCOME, WHOLESALE15), cash/UPI/card/Khata,
  amount tendered with change-due, notes, pending/completed orders.
- **GST invoicing** — per-HSN slabs from `config.js` (5/12/18%), discount
  apportioned per line before tax, CGST/SGST split, printable invoice at
  `/orders/:id/invoice`, and an accountant reconciliation tab comparing
  ledger vs invoice totals.
- **Orders** — search/status/date-range/payment/customer filters, cancel
  (restocks + reverses Khata), status transitions (pending → completed),
  returns (restock + refund amount), CSV export.
- **Khata** — credit limits enforced at checkout, settlements (cash/UPI/NEFT),
  customer statements (`GET /api/customers/:id/statement`), customer CSV.
- **Manage** — add/edit products, stock adjustments, purchases (stock-in with
  supplier/cost), expenses, shop settings (`PUT /api/settings`),
  audit log, backup/reset.
- **Analytics** — `GET /api/reports/analytics`: revenue, avg order value,
  units, sales by day/category/payment, GST by slab, top products, low-stock
  list, and estimated profit (revenue − purchases − expenses − returns).
  Dashboard summary at `GET /api/reports/dashboard`; health at `/api/health`.

## Agent & Automations

A local agent (no external API key / LLM required) answers plain-language
questions by running registered **skills** against live data, in the **Agent**
tab or over HTTP:

- `GET /api/agent/skills` — skill registry (read-only vs mutating)
- `POST /api/agent/chat` `{message}` — e.g. *"today sales"*, *"who owes khata?"*,
  *"low stock"*, *"GST mismatch"*, *"statement of Meera"*, *"daily closing"*
- `POST /api/agent/run` `{skill, args, confirm}` — call a skill directly.
  Mutating skills (`record_expense`, `adjust_stock`, `record_purchase`)
  require `confirm:true`; without it you get a `needsConfirmation` preview.

**Automations** (`lib/automations.js`) raise notifications for low/out-of-stock,
Khata near credit limit, GST mismatches and pending orders:
`GET /api/automations`, `POST /api/automations/run`. Set
`AGENT_SCHEDULE_MS=900000` to run them on a timer in the server process.

All agent runs are audit-logged (`GET /api/agent/log`).

## v2.8 — Professionalization

- **Stack upgraded:** Express 5.3 (built-in JSON parser, `body-parser` removed),
  nodemailer 11; lockfile regenerated (`npm ci` ready).
- **Tooling:** ESLint 9 flat config (`npm run lint`, 0 errors/warnings),
  repo-wide syntax gate (`npm run check`, 60 files), GitHub Actions CI
  (Node 18/20/22: check + lint + test + smoke).
- **Runtime hardening:** CSP + CORS allowlist (`CORS_ALLOWED_ORIGINS`),
  `trust proxy` opt-in, invalid-JSON → clean 400, graceful SIGTERM/SIGINT
  shutdown, `/ready` readiness endpoint distinct from `/health` liveness.
- **Deployment:** production `Dockerfile` (non-root, `/data` volume,
  healthcheck) + `.dockerignore`; `.env.example` documents every variable.
- **Docs:** `docs/architecture.md`, `docs/deployment.md`, `CONTRIBUTING.md`,
  `SECURITY.md`, structured `CHANGELOG.md`; README reorganized
  (Run → Features → Agent → Release notes → Layout).
- **Data integrity:** `GET /api/admin/audit-data` verifies every stored
  reference (orders→products/customers, settlements, purchases, plans) and
  ID-counter sanity.
- **Cleanup:** stale `console.log` in `server.js` replaced by structured
  shutdown logging; loose `==` ID comparisons made explicit
  (`String(a) === String(b)`); 130 tests passing.

## Release notes

Full release history is in [CHANGELOG.md](CHANGELOG.md). The sections below were kept for the feature notes of each release.

## v1.2 additions

- **DB-backed coupons** — create/update/delete from the Manage tab
  (`POST/PUT/DELETE /api/coupons`); DB coupons override `config.js` defaults.
- **Wholesale pricing + barcodes** — products can carry `wholesalePrice`
  (auto-applied for Wholesale customers at checkout and in live preview) and
  a `barcode` searchable in the POS.
- **Order repeat & restore** — `POST /api/orders/:id/repeat` clones a bill;
  `POST /api/orders/:id/restore` undoes a cancellation (stock + Khata re-applied).
- **Thermal receipt** — 80mm print view at `/orders/:id/receipt`.
- **GST filing report** — `GET /api/reports/gst?from&to` (per-slab/per-HSN
  taxable, CGST/SGST) shown in Analytics; analytics accepts `from/to` too.
- **Stock ledger** — `GET /api/reports/stock-ledger` derives movements from
  orders, purchases and returns.
- **CSV import** — `POST /api/import/products` `{csv}` or `{rows}` (Manage tab file picker).
- **Day close** — `POST /api/reports/day-close` records the day's totals.
- **Pagination** — `GET /api/orders?page=1&limit=25` returns an envelope
  (bare array remains the default for compatibility).
- **Agent skills** `khata_reminder` (drafts, never sends) and `purchase_order`.
- **PWA** — `manifest.webmanifest` + app-shell service worker (`public/sw.js`).

## v1.3 additions

- **Optional PIN auth** — set `SHOPLEDGER_PIN`; mutating API calls then require
  the `x-shop-pin` header (topbar PIN field in the UI). Unset = unchanged behavior.
- **Loyalty points** — 1 pt earned per ₹100 billed, 1 pt = ₹1 off at checkout
  (`redeemPoints` in order/preview payloads); cancel/restore refund & re-apply
  correctly. Agent skill: `customer_points`.
- **Expiry tracking** — product `expiryDate`, POS/catalogue warnings, automation
  alerts (`expiry_soon`), agent skill `expiry_report`.
- **Price history** — every price change is recorded
  (`GET /api/products/:id/price-history`).
- **Dynamic categories** — POS pills built from live product categories
  (`GET /api/categories`) instead of a hardcoded list.
- **Shop settings panel** (Manage) incl. UPI ID — invoices/receipts render a
  `upi://pay` link for the bill total when set.
- **Bulk stock adjust** — `POST /api/products/bulk-adjust` (all-or-nothing).
- **Copy Bill** button in order history (clipboard bill summary).

## v1.4 additions

- **Suppliers & payables** — supplier records, purchases linked by
  `supplierId` (legacy free-text supplier names still aggregate), payments
  against payables (`GET /api/suppliers`, `POST /api/suppliers/:id/payments`),
  agent skill `supplier_dues`.
- **Staff shifts & cash drawer** — open/close shifts with expected-cash and
  variance reconciliation (`POST /api/shifts/open|close`); orders are stamped
  with the open shift. Agent skill `shift_status`.
- **Held bills** — park a cart and recall it later (`/api/held-bills`, POS drawer).
- **Manual discount** — cashier discount field on POS/preview/checkout,
  capped at the bill subtotal (stacks with coupon + points tax-correctly).
- **Returns credit Khata** — returning a Khata-billed order now credits the
  customer's ledger back (previously only restocked).
- **P&L report** — `GET /api/reports/pnl` (net sales excl. GST, COGS from
  `costPrice`, gross margin, expenses, returns, net profit; unknown-cost
  quantities flagged). Agent skill `pnl`.
- **Barcode scanner wedge** — fast-typed codes + Enter add the product to the bill.
- **GSTIN validation** on customer create/update; order search also matches
  phone numbers and item names.

## v1.5 additions

- **WhatsApp bill sharing** — "WhatsApp" button in order history and a
  "Send on WhatsApp" link on the printed invoice (`lib/share.js` normalizes
  Indian numbers to `wa.me` links with the full bill text prefilled).
- **Purchase returns** — return stock to a supplier against an original
  purchase (`POST /api/purchase-returns`): stock deducts (capped at unreturned
  qty), supplier payable reduces. Manage-tab button + agent skill.
- **Stock take** — record physical counts (`POST /api/stock-takes`), sets
  absolute stock, stores per-line variance history. Manage-tab form.
- **Customer CSV import** — `POST /api/import/customers` (GSTIN-validated),
  mirroring product import.
- **GST HSN CSV export** — `GET /api/reports/gst.csv?from&to` (download link
  in Analytics) for accountant filing.
- **New reports** — inventory valuation at cost/sell price
  (`/api/reports/inventory-valuation`), dead stock (`/api/reports/dead-stock?days=90`),
  Khata aging buckets (`/api/reports/khata-aging`), plus matching agent skills
  (`dead_stock`, `khata_aging`, `inventory_valuation`, `record_purchase_return`).

## v1.6 additions

- **Staff users & PIN roles** — DB users with scrypt-hashed PINs
  (`POST/PUT /api/users`, Manage-tab panel): cashiers can bill but cannot
  change settings, product prices, coupons, or admin endpoints (403);
  the `SHOPLEDGER_PIN` env PIN remains a super-admin fallback. Bootstrap
  rule: while no admin exists, a signed-in cashier may create the first
  admin. Signed-in user shown in the topbar (`GET /api/auth/me`); order
  audit entries are stamped with the user.
- **Snapshot backups** — on-disk backups next to the DB with 10-file
  rotation: `POST/GET /api/admin/backupss`, `POST /api/admin/backups/:name/restore`
  (admin key + admin PIN), Manage-tab create/list/restore UI.
- **Customer credit hold** — deactivate a Khata account
  (`active:false`) to block further credit billing until reactivated.
- **Cart autosave** — the POS cart persists in `localStorage` across reloads
  (cleared on order placement / Clear).
- **Keyboard shortcuts** — `/` search, `Ctrl+S` hold bill, `Ctrl+Enter`
  place order, `?` help overlay (plus existing barcode-scanner wedge).
- **Analytics date range** — from/to inputs drive analytics + GST report/CSV.
- **Bulk Khata reminders** — agent skill `khata_reminders_all` drafts
  messages for all 60+ day dues.
- **Invoice prefix setting** — configurable invoice number prefix
  (Shop Settings, default `INV-`).

## v1.7 additions

- **Split payments** — tender across cash/UPI/card in one bill
  (`payments: [{mode, amount}]`); `paymentMode` records the largest portion
  for compatibility, shift cash counts only the cash portion, analytics
  distributes by tender type. Khata bills accept part-payments at billing
  that settle immediately against the debit.
- **Order idempotency** — `idempotencyKey` on order creation: retries return
  the original order instead of double-billing/double-deducting (the POS
  generates a fresh key per bill).
- **Webhook alerts** — set `SHOPLEDGER_WEBHOOK_URL` and automation alerts are
  POSTed as JSON (manual run and scheduled runs).
- **Scheduled snapshot backups** — the automation scheduler also creates a
  backup when the newest snapshot is older than 24h (10-file rotation kept).
- **Order archiving** — `POST /api/admin/archive` `{before}` moves old
  completed/cancelled orders out of the live list (pending never archived).
- **Delivery challan** — printable dispatch note at `/orders/:id/challan`
  (quantities only, no prices) with signature lines; linked for pending orders.
- **Credit days & overdue aging** — per-customer `creditDays` drives due
  dates/overdue flags in Khata aging and the bulk-reminder skill.
- **Richer `/health`** — DB counts (incl. archived), open-shift flag, backup count/last time.

## v1.8 additions

- **Decimal / weight quantities** — loose goods sold by weight (`unit: kg/litre/...`
  or `decimalQty: true`) accept fractional quantities everywhere (orders,
  purchases, purchase returns, stock-take); discrete items still require whole
  numbers. POS steppers step 0.5 for weight items.
- **Supplier statements** — `GET /api/suppliers/:id/statement` (JSON) and a
  printable HTML statement (`?format=html`, Manage-tab button), plus agent
  skill `supplier_statement`.
- **GSTR-1 B2B CSV** — `GET /api/reports/gstr1.csv?from&to`: invoice-wise,
  slab-wise rows for GSTIN customers (GSTIN snapshotted onto orders at
  billing), with place-of-supply and CGST/SGST split.
- **Auth lockout & agent rate limiting** — 5 failed PINs lock a client for
  5 minutes (429 with retry time); `/api/agent/*` POSTs limited to 60/min.
- **Daily token numbers** — each order gets a per-day token (shown on the
  delivery challan) for counter/dispatch queues.
- **Cash denomination counter** — count notes at shift close in the Manage
  tab; total fills the counted-cash field for variance calculation.
- **WhatsApp reminder links** — Khata reminder drafts now carry ready-to-send
  `wa.me` URLs when the customer phone is known.

## v1.9 additions

- **Purchase orders** — draft POs manually or generated from reorder
  suggestions (`POST /api/purchase-orders[/from-suggestions]`), status flow
  draft → ordered → received/cancelled; receiving books purchases and adds
  stock (double-receive blocked). Manage-tab panel + confirmation-gated
  agent skills (`create_purchase_order`, `receive_purchase_order`).
- **Sales commission** — orders are stamped with the signed-in user
  (`createdBy`); `commissionPercent` shop setting drives
  `GET /api/reports/commission` (per-user gross + commission, Analytics box,
  agent skill `commission_report`).
- **Cash book** — chronological cash in/out with running balance
  (`GET /api/reports/cash-book.csv`): cash sales, Khata cash settlements,
  cash expenses/supplier payments. Khata part-payments count once (via the
  settlement entry, not the order).
- **Order source & delivery date** — channel (counter/phone/WhatsApp/online)
  and optional delivery-by date on POS; shown on the delivery challan.
- **Overdue dispatch alerts** — automation fires for pending orders past
  their delivery date.
- **Cancelled invoice watermark** — cancelled orders' invoices/receipts are
  stamped void so they can't be misused as tax invoices.
- **Restore from upload** — `POST /api/admin/restore-upload` replaces the DB
  from uploaded JSON (structure-validated, admin key required).

## v2.0 additions

- **Interstate IGST** — when a customer's GSTIN state differs from the shop's
  state code, checkout (and live preview) charges IGST instead of CGST+SGST;
  invoices label it, orders stamp `interstate`/`igst`, and the GST report +
  GSTR-1 CSV split IGST from CGST/SGST. Intra-state behavior is unchanged.
- **Dispatch workflow** — pending orders can be dispatched with an assignee
  (`POST /api/orders/:id/dispatch`, pending → dispatched → completed);
  challan shows assignee, dashboard/automations count dispatched orders as
  in-flight, overdue-dispatch alerts cover both states. Agent skill
  `dispatch_order`.
- **Token in order list** — daily token shown under the order number.
- **WhatsApp catalogue sharing** — agent skill `share_catalog` and a
  Manage-tab button build a `wa.me` price-list link from in-stock items.
- **Audit log CSV** — `GET /api/audit.csv`.
- **Receipt width setting** — 80mm/58mm thermal format (Shop Settings).
- **Analytics FY preset** — one click fills the current financial-year range.
- **Idle PIN lock** — saved PIN clears after 15 minutes without activity.
- Order search now also matches notes text.

## v2.1 additions

- **Email invoices** — `POST /api/orders/:id/email` sends the GST invoice
  (HTML + text) via SMTP (`SMTP_*` env vars, nodemailer); returns 503 with a
  clear message when email isn't configured. Customer records now carry an
  email (POS prompt pre-fills it from the order).
- **Loyalty tiers** — Bronze 1× / Silver 2× (≥₹10k lifetime billed) /
  Gold 3× (≥₹50k) points multipliers, stamped on the order and shown in
  the agent's points answer.
- **Approval thresholds** — cashiers cannot record expenses over ₹5,000 or
  give >20% combined (points + manual) discount; admins (or the env PIN) can.
- **Delivery charges & dispatch payouts** — charge set at billing or at
  dispatch (added to the bill total, shown on invoice/receipt);
  `GET /api/reports/dispatch` groups deliveries/charges by assignee.
- **Purchase expiry stamping** — receiving stock with an expiry date sets the
  product's earliest expiry automatically.
- **Credit-limit suggestions** — agent skill `credit_suggestion` recommends
  raising/cutting/holding a customer's limit from settlement behaviour.

## v2.2 additions

- **Buy-X-get-Y-free offers** — per-product `offer: {buy, free}`: free units
  are stamped on the line (`chargeQty`/`freeQty`), pricing/invoice charge
  only paid units while stock deducts the full quantity. Set via the product
  form; badge shown in the catalogue.
- **Per-customer contract pricing** — `priceList` on a customer overrides
  wholesale/retail at checkout and in live preview
  (`PUT /api/customers/:id/prices`, 0 removes an entry; Manage-tab form).
- **Product deactivation** — `DELETE /api/products/:id` soft-deactivates:
  hidden from the POS catalogue (still visible in Inventory Audit with an
  Activate/Deactivate toggle for admins) and blocked at checkout; history kept.
- **Wastage register** — record damaged/expired stock
  (`POST /api/wastage`, values loss at cost), grouped reporting at
  `GET /api/reports/wastage`, Manage-tab form + confirmation-gated agent skill.

## v2.3 additions (enhancements)

- **Amount in words** — invoice and thermal receipt show the total in
  Indian-system words (crore/lakh/thousand) via `lib/words.js`.
- **Printable Khata statements** — `GET /api/customers/:id/statement?format=html`
  renders a running-balance statement (Print button in the Khata tab).
  (Also removes a duplicated statement route in `routes/manage.js`.)
- **Store read cache** — `lib/store.js` caches the parsed DB keyed by file
  mtime+size and hands out deep clones, so repeated reads skip disk/parse
  while unwritten mutations can never leak between requests.
- **POS preview debounce** — live price preview is coalesced (250ms) with
  stale-response protection, so fast typing/stepping fires one request.
- **Orders pagination UI** — Prev/Next pager wired to the envelope API
  (25/page, page info + total).
- **Catalogue sorting** — sort by name / price / stock in the POS header.
- **Khata search** — filter accounts by name/phone.
- **Agent chat persistence** — history saved in `localStorage` (last 40
  messages, restored on the Agent tab) with a typing indicator.
- **Bulk stock-take entry** — paste `SKU,Qty` lines (Manage tab) to count
  many products in one submission.
- **Held-bill totals** and a **dashboard "last updated" timestamp**.

## v2.4 additions

- **Auto purchase-order drafts** — when a scheduled/manual automation run
  raises new low-stock alerts and no open PO exists, a draft PO is created
  from reorder suggestions (with its own notification; never duplicated
  while one is open).
- **Payment idempotency** — Khata settlements and supplier payments accept
  `idempotencyKey`: retries return the original entry instead of
  double-posting (POS buttons generate a key per attempt).
- **Purchase-order email** — `POST /api/purchase-orders/:id/email` sends the
  PO text to the supplier (falls back to the supplier's email on file);
  email endpoints are rate-limited (10/min).
- **Held-bill pruning** — automation runs drop parked bills older than 7 days.
- **Birthday alerts** — customer DOBs (new field, form + CSV import) trigger
  a birthday automation on the day.
- **Price-hike approval** — cashiers may edit prices up to +10%; larger hikes
  need an admin PIN (small edits remain allowed).
- **Day-close webhook** — recording a day close POSTs a `day_close` event to
  `SHOPLEDGER_WEBHOOK_URL` when configured.
- **Negative-balance display** — advances (overpaid Khata) show as
  "Advance ₹x" instead of a negative amount; `fmtMoney` handles negatives.
- GSTIN remains format-validated only (existing seed/sample GSTINs are not
  checksum-valid, so checksum enforcement was deliberately not added).

## v2.5 additions

- **Quick-create customer at POS** — tick "Save as Khata customer" with a
  typed name/phone and the account is created on the spot (Khata billing
  works immediately for the new customer).
- **Product aliases & favourites** — comma-separated search aliases
  (e.g. "chai, doodh") matched in catalogue/API search; star products to
  pin them in a favourites bar above the catalogue (click adds to bill).
- **Printable shelf labels** — `GET /api/labels` renders name/price/barcode
  label sheets for active products (Labels button in the POS header).
- **Stock reservations** — reserve/release sellable units per product
  (`POST /api/products/:id/reserve`, Manage-tab controls); checkout checks
  sellable stock as before.
- **Minimum order & free delivery** — shop settings (`minOrderValue`,
  `freeDeliveryAbove`) enforced at checkout: small carts are rejected and
  delivery charges are waived over the threshold.
- **Agent conversations** — compound commands ("low stock; who owes khata?"
  or "…and then …") run in sequence, and context pronouns work
  ("statement of Meera" → "uska balance batao"). Context is threaded
  through `/api/agent/chat` and kept by the chat UI.
- **Payable ageing** — supplier dues aged by oldest purchase
  (`GET /api/reports/payable-aging`, agent skill `payable_aging`).

## v2.6 additions

- **Purchase rate contracts** — lock a supplier rate per product
  (`POST /api/rate-contracts`, optional `validUntil`); purchases with
  `useContractRate` price at the locked rate automatically. Manage-tab form
  + agent skill `set_rate_contract`.
- **Payment plans (installments)** — split big Khata totals into scheduled
  dues (`POST /api/payment-plans`, `POST /payment-plans/:id/pay`): equal
  installments with the remainder on the last, due-date alerts in
  automations, Manage-tab panel + agent skills
  (`create_payment_plan`, `pay_installment`).
- **Restock alerts** — receiving a purchase order posts a `restock_received`
  notification (units inward + purchases booked).
- **Delivery payout sheet** — `GET /api/reports/delivery-sheet.csv`: one row
  per dispatched/completed delivery with rider charges (Manage exports).
- **Supplier advances display** — overpaid suppliers show a green
  "Advance ₹x" instead of a negative payable (mirrors the Khata fix).

## v2.7 additions

- **Salesmen** — registry (`/api/salesmen`) with per-salesman order/billing
  performance; orders are stamped with the salesman (POS dropdown) and the
  `salesman_performance` agent skill reports totals.
- **Product batches (FEFO)** — track lots by batch number/expiry/cost
  (`/api/batches`); sales consume earliest-expiring batches first and the
  order records which batches were picked. Expiring-batch alerts join the
  automation feed (`batch_expiring`), plus `expiring_batches` agent skill.
  Product stock remains the availability source of truth; batches are the
  lot ledger.
- **Vendors** — service-provider registry (transporters, packers, repairs)
  with type filtering (`/api/vendors`).
- **Stock valuation snapshots** — freeze the full stock position at sell
  price/cost for audits (`POST /api/reports/valuation-snapshots`); later
  changes never alter a taken snapshot.
- **UPI QR on invoices** — when a UPI ID is configured, the invoice embeds a
  QR-style glyph panel for the exact bill amount (`lib/qr.js`, decorative —
  the literal `upi://pay` string is also printed; use a real QR library for
  scan-to-pay if cameras must read it).

## Layout

`server.js` mounts routers (`routes/`) over pure logic in `lib/`
(pricing, tax, coupons, inventory, ledger, invoice, reports, manage, store).
Data lives in `data/db.json` (git-ignored; `lib/seed.js` is the starter copy).
