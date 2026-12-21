---
name: add-pos-feature
description: Implement a new ShopLedger feature end-to-end (lib logic, route, store, UI, tests). Use when adding any user-visible POS capability such as a new report, workflow, field, or skill.
---

# Add a ShopLedger feature end-to-end

Work in this order; reuse existing modules before creating new ones.

1. **Locate the owner module.** Calculations belong in `lib/` (e.g. `lib/pricing.js`,
   `lib/reports.js`, `lib/manage.js`, `lib/ledger.js`); HTTP wiring only in
   `routes/`. Match CommonJS style: `var`, `require`/`exports`, single quotes.
2. **Store changes first (if new data).** Add the collection and any counter to
   `ensureStructure` in `lib/store.js`. If it needs starter rows, mirror them in
   `lib/seed.js`. Never commit `data/db.json` (gitignored).
3. **Implement logic in `lib/`.** Keep money math in `lib/pricing.js#computeTotals`
   and use `round2`. Preserve paired mutations (stock reserve/release, Khata
   charge/reverse, points earn/redeem) — see root `AGENTS.md` invariants.
4. **Wire the route** in the matching router (`routes/products.js`,
   `routes/orders.js`, `routes/manage.js`, `routes/reports.js`,
   `routes/agent.js`, `routes/customers.js`). Re-resolve prices, stock, and
   coupons server-side; never trust client-sent prices. Append an audit entry
   (`store.appendAudit`) for meaningful mutations and `store.write(db)`.
5. **Agent surface (if relevant).** Register read-only skills for free in
   `lib/agent.js` (`skill(...)` + an intent rule in `parseIntent`). Mutating
   skills must go through the existing confirmation flow (`mutating: true`).
6. **UI in `public/`.** Vanilla SPA only: extend `public/index.html` markup and
   reuse helpers in `public/js/app.js` (`get`, `post`, `put`, `fmtMoney`,
   `loadProducts`, `loadCustomersDropdown`, `loadDashboardSummary`). No build step.
7. **Tests.** Add `test/features<N>.test.js` or extend the closest suite using
   `node:test` + `assert/strict` and an in-memory `baseDb()` factory, following
   `test/features4.test.js`. Cover the failure/edge path, not just the happy path.
8. **Verify.** Run `npm test` and `node --check` on every changed JS file.
   For HTTP changes, smoke test: start with `SHOPLEDGER_DB=<temp> PORT=3210 node server.js`,
   exercise the new endpoints (send `x-shop-pin` header if `SHOPLEDGER_PIN` is set),
   then kill the process and delete the temp DB.
9. **Release bookkeeping if user-visible:** bump the version in `package.json`
   and the pill in `public/index.html`, add a `README.md` section, then commit
   and push to `origin main` (see `release-shopledger` skill).
