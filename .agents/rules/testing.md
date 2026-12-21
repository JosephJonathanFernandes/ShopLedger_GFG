---
trigger: model_decision
description: Use when adding, changing, or running tests, or when verifying a change before claiming it is done.
---

# Testing rules

- Framework: built-in `node:test` only (`npm test` = `node --test`). There is
  no Jest/Vitest, no coverage threshold, and no lint/typecheck — don't add config.
- Test files live in `test/*.test.js` (`node:test` + `assert/strict`), using
  in-memory `baseDb()` factories as in `test/features4.test.js`. Never point
  tests at the real `data/db.json`; for HTTP tests use a temp `SHOPLEDGER_DB`.
- Coverage priorities, in order: money/GST fixtures (`test/invoice.test.js`),
  coupon caps/minimums, stock reserve/release, Khata credit limits and
  settlements, cancel/restore pairing, loyalty points, shift variance,
  supplier payables, expiry alerts.
- Every bug fix gets a regression test that fails without the fix; every new
  feature gets at least one edge/failure-path test, not only the happy path.
- Verification commands: `npm test`, plus `node --check <changed-file>.js`
  for `server.js`, `routes/*.js`, `lib/*.js`, and `public/js/app.js`.
- For route/UI changes, also run the canonical smoke test `scripts/smoke.ps1`
  (temp DB, auto-cleanup; `x-shop-pin` header handled if `SHOPLEDGER_PIN` is set).
- Report the actual test count and result (`# pass`, `# fail`) — never claim
  success without running the suite.
