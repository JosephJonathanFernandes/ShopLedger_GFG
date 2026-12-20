# Repository Guidelines

## Project Structure & Module Organization

ShopLedger is a Node.js and Express point-of-sale application. `server.js` mounts the API routers and serves the browser UI from `public/`. Route handlers live in `routes/`, grouped by products, orders, customers and reports. Business logic lives in `lib/`, including pricing, tax, coupons, inventory, ledger and invoice calculations. `config.js` contains shop settings and rate tables. `data/db.json` is the persistent JSON store. Browser scripts and styles live in `public/js/` and `public/css/`. Architecture documentation lives in `docs/`.

## Development Commands

- `npm install` installs the dependencies listed in `package.json`.
- `npm start` runs `server.js`, using port 3000 unless `PORT` is set.
- `npm test` currently exits with an error because no test suite is configured.

There is no separate build step.

## Coding Style & Naming

Match the existing CommonJS modules using `require` and `exports`. Use two-space indentation, single-quoted strings and semicolons. Name files with lowercase names and functions with camelCase, such as `computeTotals`. Keep HTTP handling in routers and reusable calculations in `lib/`.

## Testing Guidelines

No test framework or coverage threshold is configured. When adding tests, prioritize coupon caps, mixed GST slabs, invoice reconciliation, stock changes and Khata limits. Use isolated data so tests cannot overwrite `data/db.json`. Document the runner and update the npm test script when introducing a suite.

## Commits & Pull Requests

Git history was unavailable in this checkout. Use concise, descriptive commit messages such as `Fix invoice GST calculation`. In pull requests, explain the change, list verification steps and link related issues. Include screenshots for UI or printable invoice changes.

## Security & Data Handling

Avoid committing credentials or real customer data. Review the hardcoded admin key in `config.js` before deployment. The store rewrites the entire JSON file, so account for concurrent writes and back up data before manual changes.
