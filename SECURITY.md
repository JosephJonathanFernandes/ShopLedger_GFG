# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately to the repository owner
(GitHub Security Advisories on this repo, or a private message to the
maintainer) — do not open a public issue with exploit details. Include:
affected endpoint/version, reproduction steps, and impact. You'll get an
acknowledgement within a few days; fixes are released as a patch version.

## Supported versions

Only the latest minor release (`2.x`) receives security fixes.

## Deployment hardening checklist

ShopLedger is designed for a trusted shop network. Before exposing it beyond
localhost:

- [ ] Set `SHOPLEDGER_ADMIN_KEY` to a long random value (enables admin
      export/backup/reset; without it those endpoints return 403).
- [ ] Set `SHOPLEDGER_PIN` and/or create staff users (Manage tab). Cashiers
      cannot change settings, prices beyond +10%, or admin endpoints.
- [ ] Put the app behind HTTPS (reverse proxy) — PINs travel in the
      `x-shop-pin` header. Set `TRUST_PROXY=1` only behind a trusted proxy.
- [ ] Restrict CORS: set `CORS_ALLOWED_ORIGINS` to your exact origin(s);
      unset means same-origin only.
- [ ] Back up `data/` regularly (`POST /api/admin/backups` or file copies);
      the store is a single JSON file — back it up before upgrades.
- [ ] Keep `data/db.json` and `.env` out of version control (both gitignored).
- [ ] Run `npm audit` periodically and apply dependency updates.
