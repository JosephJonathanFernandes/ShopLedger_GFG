# Contributing to ShopLedger

Thanks for helping improve ShopLedger. This project is a single-process
Node.js/Express POS with a JSON store and a vanilla-JS UI. Please read
`AGENTS.md` first — it documents the architecture, invariants, and exact
commands (also enforced by the agent config in `.agents/` and `.opencode/`).

## Setup

```bash
npm ci        # or: npm install
npm start     # http://localhost:3000
npm test      # node --test (built-in node:test, no framework)
npm run check # syntax-check every JS file
npm run lint  # ESLint (flat config, eslint.config.js)
```

Node ≥ 18 is required. There is no build step.

## Ground rules

- **CommonJS style:** `var`, `require`/`exports`, single quotes, 2-space
  indent, semicolons. Match surrounding code.
- **Logic in `lib/`, HTTP in `routes/`** (thin handlers). Money math only in
  `lib/pricing.js`; use `round2`. Keep invoice ⇔ checkout totals identical
  (see `test/invoice.test.js`).
- **Paired mutations:** stock reserve/release, Khata charge/reverse, loyalty
  earn/redeem must stay consistent across create/cancel/restore/return.
- **Dates** are stored `DD/MM/YYYY` — compare via `lib/dates.js#comparableKey`.
- **New collections** go in `lib/store.js#ensureStructure` (+ `lib/seed.js`
  only for starter data). Never commit `data/db.json`.
- **Tests:** add/extend `test/features*.test.js` using in-memory `baseDb()`
  factories. Every bug fix needs a regression test. Never test against the
  real `data/db.json` — use a temp `SHOPLEDGER_DB`.
- **Smoke test** HTTP changes with `npm run smoke` (`scripts/smoke.ps1`).

## Pull requests

1. Branch from `main`, keep the change focused.
2. Run `npm run check`, `npm run lint`, `npm test` — all must pass. CI runs
   the same matrix on Node 18/20/22.
3. If user-visible: bump the version in `package.json` **and** the pill in
   `public/index.html`, and add a README section. Include screenshots for UI
   or printable-invoice changes.
4. Commit with a concise message (`vX.Y.Z: summary` for releases,
   `fix(scope): …` otherwise) and describe verification steps in the PR.

## Agent workflows

Reusable workflows live in `.agents/skills/` (`add-pos-feature`,
`fix-money-gst-bug`, `release-shopledger`); reviewer/feature-builder agents
and slash commands (OpenCode/Antigravity) are in `.opencode/` and
`.agents/agents/`. ` /test-all`, `/smoke-api`, and `/review-staged` commands
mirror the manual checks above.
