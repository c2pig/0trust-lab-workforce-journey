# 0trust-lab-workforce-journey

**Lab 1 — Workforce Identity Lifecycle** for [`c2pig/0trust.dev`](https://0trust.dev) (`/workforce-journey`, Archetype A).

SCIM 2.0 Joiner & Separation-of-Duties enforcement, 2-step 15-minute JIT privilege elevation, Entra External ID OIDC, and instant Universal Logout (CAEP) revocation.

- **Live Endpoint**: `https://lab.0trust.dev/workforce-journey`
- **Local Dev URL**: `http://localhost:5174/workforce-journey/`
- **API Prefix**: `/api/workforce-journey`
- **Architecture & Diagrams**: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

## Role-Play Seats

- **Maya Lin** (`Finance Ops`) — *FinCore Treasury ERP + Access Hub*
- **Marcus Chen** (`Finance Manager`) — *AccessGuard Approval Inbox*
- **Priya Nair** (`SecOps`) — *Identity Threat Console*

## Quick Start (Local Development)

The sandbox runs out of the box with in-memory state (`KV_BACKEND=memory`) and no external cloud secrets required:

```bash
npm ci
cp .env.example .env
npm run dev
```

This starts both the Vite frontend (`http://localhost:5174/workforce-journey/`) and the local Hono API server (`http://127.0.0.1:8080`, proxied via `/api`).

## Verification & Build

```bash
npm run typecheck
npm test
npm run build
npm run preview   # Preview built SPA on http://localhost:4174/workforce-journey/
```

## API Surface

- `/api/workforce-journey/config`
- `/api/workforce-journey/login-provision`
- `/api/workforce-journey/jit-submit`
- `/api/workforce-journey/jit-decision`
- `/api/workforce-journey/request-jit`
- `/api/workforce-journey/protected-call`
- `/api/workforce-journey/logout`
- `/api/workforce-journey/entra/login`
- `/api/workforce-journey/entra/callback`
- `/api/workforce-journey/entra/session`
- `/api/workforce-journey/pam/requests`
- `/api/workforce-journey/pam/requests/:id/approve`
- `/api/workforce-journey/pam/requests/:id/deny`
- `/api/workforce-journey/pam/requests/:id/revoke`
- `/api/workforce-journey/pam/cron/expire`

## Environment Variables

See [`.env.example`](.env.example) for all supported runtime, Firestore/KV, OTLP telemetry, and optional integration variables. Never commit `.env` or real credentials.
