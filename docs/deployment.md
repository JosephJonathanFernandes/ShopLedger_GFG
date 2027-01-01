# Deployment Guide

## Prerequisites

- Node.js ≥ 18 (20 LTS recommended) or Docker
- A writable data directory for `db.json` (add `SHOPLEDGER_DB` if custom)

## Local / bare metal

```bash
npm ci            # or: npm install
cp .env.example .env   # then export the vars you need (see below)
npm start         # http://localhost:3000
```

On first run with no `data/db.json`, the app seeds starter data from
`lib/seed.js`. Production shops should start from an empty custom
`SHOPLEDGER_DB` path and enter real products/customers (or CSV-import them).

## Docker

```bash
docker build -t shopledger .
docker run -d --name shopledger \
  -p 3000:3000 \
  -v shopledger-data:/data \
  -e SHOPLEDGER_ADMIN_KEY="<long-random>" \
  -e SHOPLEDGER_PIN="<admin-pin>" \
  shopledger
```

The image runs as a non-root user, stores data in the `/data` volume, and
has a built-in `/health` healthcheck. Backups land in `/data/backups`.

## Reverse proxy (recommended for internet exposure)

Terminate TLS in nginx/Caddy/Cloudflare in front of the app, restrict the
origin by IP/VPN where possible, set `TRUST_PROXY=1`, and keep
`CORS_ALLOWED_ORIGINS` unset (same-origin) unless you serve the UI elsewhere.

## Environment variables

See `.env.example` for the full list: `PORT`, `SHOPLEDGER_DB`,
`SHOPLEDGER_ADMIN_KEY`, `SHOPLEDGER_PIN`, `AGENT_SCHEDULE_MS`,
`SHOPLEDGER_WEBHOOK_URL`, `SMTP_*`, `CORS_ALLOWED_ORIGINS`, `TRUST_PROXY`.

## Backups & updates

- In-app: Manage tab → "Create Snapshot Backup" (admin key required), or
  `POST /api/admin/backups?key=…`. The scheduler also snapshots daily when
  `AGENT_SCHEDULE_MS` is enabled.
- File-level: copy `data/db.json` (and `data/backups/`) before upgrading.
- Upgrade: `git pull && npm ci && npm test && npm start`. The store
  auto-migrates missing collections via `ensureStructure` — no migration step.

## Health & readiness

- `GET /health` — liveness + version + DB counts + backup status (200 always
  when the process is up; includes `dbError` if the DB is unreadable).
- `GET /ready` — readiness (503 if the DB cannot be read). Use for load
  balancers / orchestrators.
