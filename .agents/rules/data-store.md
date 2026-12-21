---
trigger: glob
globs:
  - "lib/store.js"
  - "lib/seed.js"
  - "lib/automations.js"
  - "lib/agent.js"
  - "routes/*.js"
---

# Data store rules

- `data/db.json` is the live database (gitignored, never commit it) and the
  whole file is rewritten on each write. Always go through `lib/store.js`
  (`read`/`write`, atomic tmp+rename) — never write the file directly.
- New collections or ID counters must be added to `ensureStructure` in
  `lib/store.js` (with safe defaults for existing DB files), and to
  `lib/seed.js` only when starter rows are intended.
- Dates are stored as `DD/MM/YYYY` strings. Compare/sort/filter only via
  `lib/dates.js#comparableKey`; accept `YYYY-MM-DD` input by normalizing first.
- Mutations come in pairs — keep them consistent: stock reserve/release,
  Khata charge/reverse (including returns crediting Khata back), loyalty
  points earn/redeem with cancel claw-back and restore re-apply.
- Record meaningful mutations with `store.appendAudit(db, ACTION, details)`.
- Tests and smoke tests must run against an in-memory DB or a temp file via
  `SHOPLEDGER_DB`, never the real `data/db.json`.
- Seed orders contain intentional GST mismatches for the reconciliation demo;
  do not silently "fix" `lib/seed.js` totals.
- Agent layer: read-only skills are free to run; mutating skills
  (`record_expense`, `adjust_stock`, `record_purchase`) require explicit
  confirmation. Automations (`lib/automations.js`) only raise notifications.
