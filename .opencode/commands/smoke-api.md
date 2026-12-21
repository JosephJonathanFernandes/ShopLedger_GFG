---
description: Smoke-test the ShopLedger HTTP API against a throwaway temp database.
agent: feature-builder
---

Smoke test the API without touching real data:

1. Pick a temp DB path and a free port, e.g. `$env:TEMP\shopledger-smoke.json`
   and `PORT=3210` (PowerShell) or `SHOPLEDGER_DB=/tmp/sl-smoke.json PORT=3210` (bash).
   Delete the temp DB first so it seeds fresh from `lib/seed.js`.
2. Start the server in the background: `node server.js`. If `SHOPLEDGER_PIN`
   is set in the environment, mutating calls need an `x-shop-pin` header.
3. Exercise, at minimum: `GET /api/health`, `GET /api/products`,
   one `POST /api/orders` followed by `GET /api/products` to confirm stock
   moved, its cancel (`POST /api/orders/:id/cancel`) to confirm stock restored,
   and `GET /api/reports/analytics`. Add endpoints relevant to $ARGUMENTS if given.
4. Report status codes and key values (order id/total, stock before/after).
5. Kill the server process and delete the temp DB. Never run this against
   the real `data/db.json`.
