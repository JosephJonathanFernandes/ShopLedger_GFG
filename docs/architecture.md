# ShopLedger Architecture

ShopLedger is a single-process Node.js/Express point-of-sale for a
kirana/wholesale shop. There is no build step and no external database:
state lives in one JSON file (`data/db.json`), written atomically.

## Layers

```
Browser (public/, vanilla JS SPA)
   │  HTTP/JSON, x-shop-pin header when auth is enabled
   ▼
server.js ── security headers · CORS allowlist · JSON parser · rate limits
   │        PIN/role middleware · static files · /health · /ready
   ▼
routes/ ─── thin HTTP handlers (no business math)
   products · orders · customers · reports · manage · agent · core
   ▼
lib/ ────── business logic (pure-ish, unit-tested)
   pricing · tax · coupons · inventory · ledger · invoice · receipt
   reports · manage · agent · automations · auth · backup · mailer
   webhook · core (salesmen/batches/vendors) · store · seed · dates ...
   ▼
data/db.json (atomic tmp+rename writes, in-process read cache)
```

## Request lifecycle (checkout)

1. `routes/orders.js#createOrder` re-resolves every line from the DB
   (price: contract > wholesale > retail; offers annotate `chargeQty`).
2. Stock is checked against *sellable* units (physical − reserved).
3. `lib/pricing.js#computeTotals` is the single money pipeline:
   coupon (DB overrides config) → per-line discount apportionment →
   HSN-slab GST (IGST when the customer's GSTIN state ≠ shop state) →
   CGST/SGST split; points/manual discounts stack pre-tax.
4. Paired mutations commit together: stock reserve, Khata charge (plus
   part-pay settlements), loyalty points earn/redeem, tier stamping,
   FEFO batch consumption, shift stamping, idempotency key recording.
5. `lib/invoice.js` recomputes from stored lines and must match checkout
   totals — the reconciliation report guards this invariant.

## Data model (single JSON document)

Collections: `products`, `orders` (+ `archivedOrders`), `customers`,
`settlements`, `purchases`, `purchaseOrders`, `purchaseReturns`, `returns`,
`expenses`, `suppliers`, `supplierPayments`, `rateContracts`, `paymentPlans`,
`salesmen`, `batches`, `vendors`, `heldBills`, `shifts`, `stockTakes`,
`wastage`, `coupons` (DB overrides), `users`, `notifications`, `agentLog`,
`auditLog`, `dayClosings`, `priceHistory`, `valuationSnapshots`,
`settings`, `idempotencyKeys`, plus `next*Id` counters. See
`lib/store.js#ensureStructure` for the authoritative list and defaults.

Dates are stored as `DD/MM/YYYY` strings (`lib/dates.js#comparableKey` for
all comparisons). Money is rounded to 2dp everywhere via `round2`.

## Cross-cutting concerns

- **Auth** (`lib/auth.js`): optional; env PIN = super-admin, DB users are
  cashier/admin with scrypt-hashed PINs. Failed-attempt lockout (5 → 5 min).
  Cashiers are blocked from admin-only actions (settings, big price hikes,
  deletes, `/api/admin/*`, big expenses/discounts).
- **Agent** (`lib/agent.js`): local, deterministic intent parser over a
  skills registry — no LLM/API key. Mutating skills require confirmation.
- **Automations** (`lib/automations.js`): rule engine raising deduped
  notifications (low stock, Khata limits, GST mismatch, expiry, overdue
  dispatch/installments, birthdays); optional timer via `AGENT_SCHEDULE_MS`,
  optional webhook delivery.
- **Backups** (`lib/backup.js`): timestamped JSON snapshots beside the DB,
  10-file rotation, restore by name or by upload.
- **Email** (`lib/mailer.js`): SMTP via nodemailer, env-gated (503 when off).

See also: `docs/deployment.md`, `CONTRIBUTING.md`, `SECURITY.md`.
