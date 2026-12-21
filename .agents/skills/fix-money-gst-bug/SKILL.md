---
name: fix-money-gst-bug
description: Diagnose and fix pricing, coupon, GST, Khata, or invoice-total discrepancies. Use whenever totals don't match between checkout, invoice, reconciliation, or reports.
---

# Fix a money/GST bug

Money flows through one pipeline — never patch a symptom downstream.

1. **Reproduce with numbers first.** Build a minimal order (items, HSNs,
   quantities, coupon) and compute expected values by hand. Use the fixtures in
   `test/invoice.test.js` as the pattern (mixed 5%/12%/18% slabs, capped coupon).
2. **Trace the single pipeline, in order:**
   - `lib/pricing.js#computeTotals` — subtotal → coupon discount (DB coupons in
     `lib/coupons.js` override `config.js`) → per-line discount apportionment →
     taxable value → tax.
   - `lib/tax.js#getRateForItem` — explicit `gstRate`, else HSN slab from
     `config.js#tax.hsnSlabs`, else default rate; `splitCgstSgst` halves tax.
   - `lib/invoice.js#computeInvoiceFigures` must return identical figures to
     checkout for the same order + coupon + DB.
   - `lib/reports.js#getGstReconciliation` / `getGstReport` and `lib/ledger.js`
     (Khata limits, settlements) consume those totals — check them last.
3. **Check the usual suspects:** discount applied after tax instead of before;
   coupon cap (`maxDiscount`) or `minOrder` missed; percent-vs-flat coupon type;
   rounding (all money must pass `round2`); wholesale price tier applied to a
   retail customer (or vice versa); points/manual discount double-counted in
   `routes/orders.js#createOrder` or `routes/reports.js` preview.
4. **Fix at the owning module** (`lib/pricing.js`, `lib/tax.js`, or
   `lib/coupons.js`), not in routes or the UI. Keep `computeTotals` signature
   backwards-compatible: `(items, code, db, extraFlatDiscount)`.
5. **Regression-test it.** Add a case to `test/invoice.test.js` (assert invoice
   figures equal checkout figures) and/or the relevant `test/features*.test.js`.
   Assert exact paise-level values with `assert.deepEqual`/`assert.equal`.
6. **Verify.** Run `npm test`. If historical seed orders mismatch in the
   reconciliation report, that is intentional demo data — do not edit
   `lib/seed.js` totals unless the task explicitly says to.
7. **Report** the root cause in one line (which stage of the pipeline, which
   module) plus the before/after totals for the repro order.
