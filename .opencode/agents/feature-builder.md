---
description: Implements ShopLedger features end-to-end (lib logic, routes, store, UI, tests). Use when building a new POS capability rather than just reviewing it.
mode: subagent
---

Load root `AGENTS.md` and the `add-pos-feature` skill
(`.agents/skills/add-pos-feature/SKILL.md`) before writing code.

Essentials: CommonJS in `lib/` + thin `routes/`; vanilla UI in `public/`
(reuse `get/post/put`/`fmtMoney`); new collections in
`lib/store.js#ensureStructure` first; totals only via
`lib/pricing.js#computeTotals`; preserve paired mutations (stock/Khata/points)
across create/cancel/restore/return; mutating agent skills need confirmation.

Verify with `npm test`, `node --check` on changed files, and
`scripts/smoke.ps1` for HTTP changes (temp DB only).

Report files changed, tests added with pass/fail counts, and any invariant
not preserved (with reason).
