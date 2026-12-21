---
name: release-shopledger
description: Cut a ShopLedger release — version bump, tests, smoke test, commit and push. Use when asked to "release", "push", "ship", or publish the current work.
---

# Release ShopLedger

There is no build or lint step; a release is tests + version sync + git.

1. **Check the tree:** `git status --short` and `git log --oneline -3`.
   Confirm `data/db.json` and `node_modules/` are not staged (both gitignored).
2. **Run the full suite:** `npm test` (must be all passing; currently 45 tests).
   Also `node --check server.js` and `node --check public/js/app.js`.
3. **Smoke test over HTTP** with an isolated DB so real data is never touched:
   start `SHOPLEDGER_DB=<temp-file> PORT=3210 node server.js`, hit
   `/api/health`, `GET /api/products`, and one mutating flow (create order or
   expense; include the `x-shop-pin` header if `SHOPLEDGER_PIN` is set).
   Kill the process and delete the temp DB afterwards.
4. **Bump the version in both places** (they must never drift):
   - `package.json` → `"version"`
   - the pill in `public/index.html` (`<span class="version-pill">vX.Y.Z</span>`)
   Search for the old version string to catch any other occurrences.
5. **Document:** add a short `## vX.Y.Z additions` section to `README.md`
   listing only what changed for users.
6. **Commit and push:** `git add -A`, one concise commit
   (`vX.Y.Z: <summary>`), `git push origin main`. Then confirm with
   `git log --oneline -2` and a clean `git status --short`.
7. **Report:** commit hash, version, test count, and the one-line feature list.
