# ProcureAI

Multi-tenant, AI-powered procurement and supplier management platform.
Employees raise purchase requests, AI agents read supplier quotations, compare suppliers and check company policy, and a human approver always makes the final call before a purchase order is created.

> Status: work in progress. Done so far: project skeleton, local infrastructure, data model, login with roles and tenant scoping.

## Stack

| Layer | Choice |
|---|---|
| Backend | Node.js, Express, TypeScript |
| Frontend | Next.js (App Router), TypeScript, Tailwind, shadcn/ui |
| Database | PostgreSQL 16 + pgvector (Prisma ORM) |
| AI | Google Gemini (free tier); a deterministic mock provider for tests |
| Orchestration | LangGraph.js, checkpointed to Postgres |
| Jobs | BullMQ + Redis (async workflows, retries) |
| File storage | SeaweedFS (S3-compatible) |
| Tests | Vitest + Supertest |

Monorepo with pnpm workspaces:

```
apps/api         Express API
apps/web         Next.js frontend
packages/shared  Roles, permissions and Zod schemas shared by API and web
infra/           Docker init scripts
```

## Run locally

Prerequisites: Node 20+, pnpm 9, Docker Desktop.

```bash
cp .env.example .env          # add GEMINI_API_KEY, or set AI_PROVIDER=mock
pnpm install
pnpm infra:up                 # Postgres+pgvector, Redis, SeaweedFS
pnpm db:migrate               # create tables
pnpm db:seed                  # demo organizations and users
pnpm dev:api                  # http://localhost:4000/health
pnpm test
```

## Test logins

All demo users share the password `Demo@1234`.

| Role | Email (Acme Steel Works) |
|---|---|
| Org Admin | admin@acme-steel.test |
| Procurement Manager | procurement@acme-steel.test |
| Approver | approver@acme-steel.test |
| Employee | employee@acme-steel.test |
| Super Admin | superadmin@procureai.test |

The same pattern works for `nimbus-motors` and `orchid-pharma`.

## Decisions

Filled in as the build goes. So far:

- **PostgreSQL + pgvector instead of a separate vector database.** Policy chunks and their embeddings live next to the organization data, so every vector search can filter by `organization_id` in the same SQL query. Tenant isolation in retrieval is enforced by the database, not by hoping the app remembers to filter.
- **Permissions in a shared package.** The role-to-permission matrix lives in `packages/shared`. The API enforces it on every route; the web app uses the same matrix only to hide buttons.
- **Environment validated at startup.** The API refuses to boot with a missing or malformed setting.
- **Session in an httpOnly cookie, user reloaded on every request.** JavaScript in the page cannot read the token, and a deactivated user or changed role takes effect at once rather than when the token expires.
- **Cross-tenant reads return 404, not 403.** A caller cannot learn that a record exists in another organization.
- **Login errors are identical** for an unknown email, a wrong password and an inactive account.
- **Money is stored as Decimal, and totals are recomputed in code.** The quotation total from the AI is never trusted; arithmetic mismatches are recorded as extraction issues.
- **Mock AI provider.** Tests never call a real model, so they are fast, free and repeatable.
- **SeaweedFS for file storage.** MinIO withdrew its public Docker images in September 2026. SeaweedFS speaks the same S3 API, so the storage code uses the standard AWS S3 client and could point at real S3 without changes.
- **Skipped: Langfuse.** It needs several extra containers, and the brief already requires our own AI usage log (tokens, cost, latency, failures), which the app records itself.
