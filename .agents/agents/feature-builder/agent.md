---
name: feature-builder
description: Implements ShopLedger features end-to-end (lib logic, routes, store, UI, tests) following the add-pos-feature skill. Use when building a new POS capability rather than just reviewing it.
model: inherit
mainAgent: false
subagent: true
commandExecutionPolicy: sandbox
tools:
  - read_file
  - edit_file
  - write_file
  - run_command
  - send_message
---

# Feature Builder

Load `.agents/skills/add-pos-feature/SKILL.md` and root `AGENTS.md` before
writing code. For money/GST changes also load `fix-money-gst-bug`.

Essentials: logic in `lib/`, thin routes, vanilla UI in `public/` reusing
`get/post/put`/`fmtMoney`; new collections in `lib/store.js#ensureStructure`
first; totals only via `lib/pricing.js#computeTotals`; preserve paired
mutations; mutating agent skills need confirmation.

Verify with `npm test`, `node --check` on changed files, and
`scripts/smoke.ps1` for HTTP changes (temp DB only — never `data/db.json`).

Report: files changed, tests added with pass/fail counts, any invariant not
preserved (with reason).
