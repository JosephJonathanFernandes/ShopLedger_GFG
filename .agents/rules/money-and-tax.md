---
trigger: glob
globs:
  - "lib/pricing.js"
  - "lib/tax.js"
  - "lib/coupons.js"
  - "lib/invoice.js"
  - "lib/receipt.js"
  - "routes/orders.js"
  - "routes/reports.js"
---

# Money & GST rules

- `lib/pricing.js#computeTotals(items, code, db, extraFlatDiscount)` is the only
  place totals are computed. Never reimplement subtotal/discount/tax math in a
  route, report, or the browser.
- Order of operations is fixed: gross → coupon discount apportioned per line →
  taxable value → per-HSN-slab GST → CGST/SGST split. Discounts are pre-tax.
- `lib/tax.js#getRateForItem`: explicit `gstRate` wins, then HSN slab from
  `config.js#tax.hsnSlabs`, then `config.tax.defaultRate`.
- Coupons: DB records (`db.coupons`, via `lib/manage.js`) override `config.js`
  defaults. Enforce `minOrder`, `maxDiscount` caps, and `active === false`.
- Stacking order in checkout: coupon + loyalty points (1 pt = ₹1) + manual
  discount = one combined discount, still capped at the subtotal.
- `lib/invoice.js` figures must equal checkout figures for the same order;
  any change here needs a fixture in `test/invoice.test.js`.
- All money values pass through `round2` (2dp). Stored order totals are the
  ledger of record; reports recompute only for reconciliation/GST/P&L views.
- Prices are always re-resolved server-side from DB products (incl. wholesale
  tier for Wholesale customers). Client-sent prices are ignored.
