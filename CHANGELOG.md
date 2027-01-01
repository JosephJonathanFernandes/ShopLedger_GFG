# Changelog

All notable changes to ShopLedger are documented here, newest first.
The detailed feature notes for each release remain in `README.md` (§ Release notes).

## [2.8.0] - 2027-01-01

### Changed
- Professionalization release: Express 5.3 + nodemailer 11 (body-parser removed, built-in JSON), ESLint 9 flat config (`npm run lint`, 0 errors/warnings), `npm run check` syntax gate (59 files), GitHub Actions CI matrix (Node 18/20/22), production Dockerfile, CSP + CORS allowlist + trust-proxy handling, graceful SIGTERM/SIGINT shutdown, `/ready` readiness endpoint, strict invalid-JSON 400s, docs (`architecture.md`, `deployment.md`, `CONTRIBUTING.md`, `SECURITY.md`), `.env.example`, dynamic customer search in pricing preview, `structuredClone` store cache retained.

## Agent & Automations

- `GET /api/agent/skills` — skill registry (read-only vs mutating)
- `POST /api/agent/chat` `{message}` — e.g. *"today sales"*, *"who owes khata?"*,
- `POST /api/agent/run` `{skill, args, confirm}` — call a skill directly.

## v1.2 additions

- **DB-backed coupons** — create/update/delete from the Manage tab
- **Wholesale pricing + barcodes** — products can carry `wholesalePrice`
- **Order repeat & restore** — `POST /api/orders/:id/repeat` clones a bill;
- **Thermal receipt** — 80mm print view at `/orders/:id/receipt`.
- **GST filing report** — `GET /api/reports/gst?from&to` (per-slab/per-HSN
- **Stock ledger** — `GET /api/reports/stock-ledger` derives movements from
- **CSV import** — `POST /api/import/products` `{csv}` or `{rows}` (Manage tab file picker).
- **Day close** — `POST /api/reports/day-close` records the day's totals.
- **Pagination** — `GET /api/orders?page=1&limit=25` returns an envelope
- **Agent skills** `khata_reminder` (drafts, never sends) and `purchase_order`.
- **PWA** — `manifest.webmanifest` + app-shell service worker (`public/sw.js`).

## v1.3 additions

- **Optional PIN auth** — set `SHOPLEDGER_PIN`; mutating API calls then require
- **Loyalty points** — 1 pt earned per ₹100 billed, 1 pt = ₹1 off at checkout
- **Expiry tracking** — product `expiryDate`, POS/catalogue warnings, automation
- **Price history** — every price change is recorded
- **Dynamic categories** — POS pills built from live product categories
- **Shop settings panel** (Manage) incl. UPI ID — invoices/receipts render a
- **Bulk stock adjust** — `POST /api/products/bulk-adjust` (all-or-nothing).
- **Copy Bill** button in order history (clipboard bill summary).

## v1.4 additions

- **Suppliers & payables** — supplier records, purchases linked by
- **Staff shifts & cash drawer** — open/close shifts with expected-cash and
- **Held bills** — park a cart and recall it later (`/api/held-bills`, POS drawer).
- **Manual discount** — cashier discount field on POS/preview/checkout,
- **Returns credit Khata** — returning a Khata-billed order now credits the
- **P&L report** — `GET /api/reports/pnl` (net sales excl. GST, COGS from
- **Barcode scanner wedge** — fast-typed codes + Enter add the product to the bill.
- **GSTIN validation** on customer create/update; order search also matches

## v1.5 additions

- **WhatsApp bill sharing** — "WhatsApp" button in order history and a
- **Purchase returns** — return stock to a supplier against an original
- **Stock take** — record physical counts (`POST /api/stock-takes`), sets
- **Customer CSV import** — `POST /api/import/customers` (GSTIN-validated),
- **GST HSN CSV export** — `GET /api/reports/gst.csv?from&to` (download link
- **New reports** — inventory valuation at cost/sell price

## v1.6 additions

- **Staff users & PIN roles** — DB users with scrypt-hashed PINs
- **Snapshot backups** — on-disk backups next to the DB with 10-file
- **Customer credit hold** — deactivate a Khata account
- **Cart autosave** — the POS cart persists in `localStorage` across reloads
- **Keyboard shortcuts** — `/` search, `Ctrl+S` hold bill, `Ctrl+Enter`
- **Analytics date range** — from/to inputs drive analytics + GST report/CSV.
- **Bulk Khata reminders** — agent skill `khata_reminders_all` drafts
- **Invoice prefix setting** — configurable invoice number prefix

## v1.7 additions

- **Split payments** — tender across cash/UPI/card in one bill
- **Order idempotency** — `idempotencyKey` on order creation: retries return
- **Webhook alerts** — set `SHOPLEDGER_WEBHOOK_URL` and automation alerts are
- **Scheduled snapshot backups** — the automation scheduler also creates a
- **Order archiving** — `POST /api/admin/archive` `{before}` moves old
- **Delivery challan** — printable dispatch note at `/orders/:id/challan`
- **Credit days & overdue aging** — per-customer `creditDays` drives due
- **Richer `/health`** — DB counts (incl. archived), open-shift flag, backup count/last time.

## v1.8 additions

- **Decimal / weight quantities** — loose goods sold by weight (`unit: kg/litre/...`
- **Supplier statements** — `GET /api/suppliers/:id/statement` (JSON) and a
- **GSTR-1 B2B CSV** — `GET /api/reports/gstr1.csv?from&to`: invoice-wise,
- **Auth lockout & agent rate limiting** — 5 failed PINs lock a client for
- **Daily token numbers** — each order gets a per-day token (shown on the
- **Cash denomination counter** — count notes at shift close in the Manage
- **WhatsApp reminder links** — Khata reminder drafts now carry ready-to-send

## v1.9 additions

- **Purchase orders** — draft POs manually or generated from reorder
- **Sales commission** — orders are stamped with the signed-in user
- **Cash book** — chronological cash in/out with running balance
- **Order source & delivery date** — channel (counter/phone/WhatsApp/online)
- **Overdue dispatch alerts** — automation fires for pending orders past
- **Cancelled invoice watermark** — cancelled orders' invoices/receipts are
- **Restore from upload** — `POST /api/admin/restore-upload` replaces the DB

## v2.0 additions

- **Interstate IGST** — when a customer's GSTIN state differs from the shop's
- **Dispatch workflow** — pending orders can be dispatched with an assignee
- **Token in order list** — daily token shown under the order number.
- **WhatsApp catalogue sharing** — agent skill `share_catalog` and a
- **Audit log CSV** — `GET /api/audit.csv`.
- **Receipt width setting** — 80mm/58mm thermal format (Shop Settings).
- **Analytics FY preset** — one click fills the current financial-year range.
- **Idle PIN lock** — saved PIN clears after 15 minutes without activity.
- Order search now also matches notes text.

## v2.1 additions

- **Email invoices** — `POST /api/orders/:id/email` sends the GST invoice
- **Loyalty tiers** — Bronze 1× / Silver 2× (≥₹10k lifetime billed) /
- **Approval thresholds** — cashiers cannot record expenses over ₹5,000 or
- **Delivery charges & dispatch payouts** — charge set at billing or at
- **Purchase expiry stamping** — receiving stock with an expiry date sets the
- **Credit-limit suggestions** — agent skill `credit_suggestion` recommends

## v2.2 additions

- **Buy-X-get-Y-free offers** — per-product `offer: {buy, free}`: free units
- **Per-customer contract pricing** — `priceList` on a customer overrides
- **Product deactivation** — `DELETE /api/products/:id` soft-deactivates:
- **Wastage register** — record damaged/expired stock

## v2.3 additions (enhancements)

- **Amount in words** — invoice and thermal receipt show the total in
- **Printable Khata statements** — `GET /api/customers/:id/statement?format=html`
- **Store read cache** — `lib/store.js` caches the parsed DB keyed by file
- **POS preview debounce** — live price preview is coalesced (250ms) with
- **Orders pagination UI** — Prev/Next pager wired to the envelope API
- **Catalogue sorting** — sort by name / price / stock in the POS header.
- **Khata search** — filter accounts by name/phone.
- **Agent chat persistence** — history saved in `localStorage` (last 40
- **Bulk stock-take entry** — paste `SKU,Qty` lines (Manage tab) to count
- **Held-bill totals** and a **dashboard "last updated" timestamp**.

## v2.4 additions

- **Auto purchase-order drafts** — when a scheduled/manual automation run
- **Payment idempotency** — Khata settlements and supplier payments accept
- **Purchase-order email** — `POST /api/purchase-orders/:id/email` sends the
- **Held-bill pruning** — automation runs drop parked bills older than 7 days.
- **Birthday alerts** — customer DOBs (new field, form + CSV import) trigger
- **Price-hike approval** — cashiers may edit prices up to +10%; larger hikes
- **Day-close webhook** — recording a day close POSTs a `day_close` event to
- **Negative-balance display** — advances (overpaid Khata) show as
- GSTIN remains format-validated only (existing seed/sample GSTINs are not

## v2.5 additions

- **Quick-create customer at POS** — tick "Save as Khata customer" with a
- **Product aliases & favourites** — comma-separated search aliases
- **Printable shelf labels** — `GET /api/labels` renders name/price/barcode
- **Stock reservations** — reserve/release sellable units per product
- **Minimum order & free delivery** — shop settings (`minOrderValue`,
- **Agent conversations** — compound commands ("low stock; who owes khata?"
- **Payable ageing** — supplier dues aged by oldest purchase

## v2.6 additions

- **Purchase rate contracts** — lock a supplier rate per product
- **Payment plans (installments)** — split big Khata totals into scheduled
- **Restock alerts** — receiving a purchase order posts a `restock_received`
- **Delivery payout sheet** — `GET /api/reports/delivery-sheet.csv`: one row
- **Supplier advances display** — overpaid suppliers show a green

## v2.7 additions

- **Salesmen** — registry (`/api/salesmen`) with per-salesman order/billing
- **Product batches (FEFO)** — track lots by batch number/expiry/cost
- **Vendors** — service-provider registry (transporters, packers, repairs)
- **Stock valuation snapshots** — freeze the full stock position at sell
- **UPI QR on invoices** — when a UPI ID is configured, the invoice embeds a
