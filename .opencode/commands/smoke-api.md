---
description: Smoke-test the ShopLedger HTTP API against a throwaway temp database.
agent: feature-builder
---

Run the canonical smoke test — do not hand-roll server/DB setup:

1. From the repo root, run `scripts/smoke.ps1` (optionally `-Port <n>`).
   It starts the server on a temp `SHOPLEDGER_DB`, checks `/api/health`,
   `GET /api/products`, a create-order → stock-deduct → cancel → stock-restored
   flow, and `/api/reports/analytics`, then cleans up and prints `SMOKE PASSED`.
   If `SHOPLEDGER_PIN` is set, the script sends the `x-shop-pin` header.
2. If $ARGUMENTS names additional endpoints/flows, exercise those manually
   against a temp DB started the same way (`SHOPLEDGER_DB=<temp> PORT=3210 node server.js`),
   then kill the process and delete the temp DB.
3. Report each check with its status code and key values (order id/total,
   stock before/after). Never run against the real `data/db.json`.
