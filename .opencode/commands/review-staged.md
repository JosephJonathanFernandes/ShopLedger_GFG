---
description: Review staged changes for ShopLedger money, data-safety, and test issues before committing.
agent: reviewer
subagent: reviewer
---

Review the staged changes — do not edit anything.

Staged files overview:

!`git diff --cached --stat`

Then read the full staged diff (`git diff --cached`) and check, in order:

1. **Money/GST:** totals computed via `lib/pricing.js#computeTotals`; discount
   pre-tax and apportioned; coupon caps/minimums; `lib/invoice.js` still
   matches checkout (`test/invoice.test.js` fixtures cover it); no
   client-trusted prices; `round2` on new money values.
2. **Paired mutations:** stock, Khata, loyalty points, supplier payables, and
   shift cash stay consistent across create/cancel/restore/return paths.
3. **Data safety:** writes via `lib/store.js` only; new collections have
   `ensureStructure` defaults; `data/db.json` and credentials are NOT staged;
   dates compared with `lib/dates.js#comparableKey`.
4. **Tests:** new/changed behavior has tests (incl. a failure path) and
   `npm test` passes — run it and quote the pass/fail counts.
5. **Release hygiene:** if `package.json` version changed, the pill in
   `public/index.html` matches and README has a section.

Output findings ordered by severity with `path:line` and the smallest fix for
each. If $ARGUMENTS is given, focus the review on that concern. Finish with a
one-line verdict: safe to commit, or fix first.
