---
description: Run the full ShopLedger test suite plus syntax checks on server and browser JS.
agent: feature-builder
---

Run the verification suite for ShopLedger and report actual results:

1. Run `npm test` (this is `node --test`; suites live in `test/*.test.js`).
   If $ARGUMENTS names a test file or pattern (e.g. `features4`, `invoice`),
   run only the matching file instead, e.g. `node --test test/features4.test.js`,
   and say so in your report.
2. Run `node --check server.js` and `node --check public/js/app.js`.
   Also `node --check` any other `.js` file changed in the working tree
   (`git diff --name-only` filtered to `.js`).
3. Report: total passed/failed from the test output, any failing test names
   with their assertion messages, and syntax-check results. Do not fix
   failures unless asked — this command only verifies.
