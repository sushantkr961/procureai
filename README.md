# ProcureAI

Multi-tenant, AI-powered procurement and supplier management platform.
Employees raise purchase requests, AI agents read supplier quotations, compare suppliers and check company policy, and a human approver always makes the final call before a purchase order is created.

> Status: work in progress. Done so far: infrastructure, data model, login with roles, tenant isolation, suppliers, purchase requests with an approval lifecycle, demo data, and the AI core (client, prompt-injection guard, extraction, hybrid policy retrieval, comparison, policy verification). Next: LangGraph workflow, tools, human approval, uploads, web UI.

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
pnpm infra:up                 # Postgres+pgvector (port 5433), Redis, SeaweedFS
pnpm db:migrate               # create tables
pnpm db:seed                  # demo data
pnpm rag:index                # chunk + embed the policy documents
pnpm dev:api                  # http://localhost:4000/health
pnpm test                     # unit + route tests (no database needed)
pnpm test:integration         # database tests (needs infra:up + db:seed)
```

## Demo data

`pnpm db:seed` resets business data and creates, deterministically:

| | Count |
|---|---|
| Organizations | 3 (Acme Steel Works, Nimbus Motors, Orchid Pharma Labs) |
| Users | 20 (6 per organization + 2 platform admins) |
| Suppliers | 30 |
| Purchase requests | 50, across every status |
| Quotations | 56, totals computed in code |
| Purchase orders | 20 (issued, draft, cancelled) |
| Policy documents | 10, in `apps/api/prisma/seed-data/policies` |
| Quotation documents | 5, in `apps/api/prisma/seed-data/quotations` |

Two requests are set up for the live AI demo: **"Bearings and housings for Line 2"** (Acme) with three supplier quotations, and **"Coolant pumps for CNC cell"** (Nimbus) with two. The Apex Precision quotation contains hidden instructions aimed at the AI; the Shree Ganesh quotation prints a grand total that does not add up and asks for a 30% advance, which Acme's policy does not allow.

## AI design

```
document ──▶ guard (code: injection patterns, untrusted-data boundary)
         ──▶ extraction agent (LLM, JSON schema) ──▶ Zod validation (1 repair) ──▶ totals recomputed in code
quotations ─▶ comparison (code: weighted scores) ──▶ explanation (LLM) ──▶ grounding check (numbers + supplier)
purchase ───▶ hybrid retrieval (pgvector + full-text, RRF, tenant-filtered) ──▶ policy agent (LLM) ──▶ citation check
```

- **One AI client** (`src/ai/client.ts`) handles timeouts, retries with exponential backoff and jitter (rate limits, timeouts, 5xx), structured-output validation with a single repair attempt, and an `AiUsageLog` row per attempt (tokens, cost estimate, latency, error code; never prompt or document text).
- **Providers:** Gemini (`AI_PROVIDER=gemini`) or a deterministic mock (`AI_PROVIDER=mock`) used by tests and offline demos. The mock replays recorded extractions for the five seed quotations.
- **Money is never calculated by the model.** The model extracts line items; totals, ranking and savings come from code.
- **Ranking is code, explanation is model.** If the model's explanation recommends a different supplier or mentions a number that is not in the data, it is discarded and a template explanation is used.
- **Every policy finding must cite a retrieved passage.** Citations to passages that were not retrieved are removed and the finding is marked `UNVERIFIED`.
- **Unknown suppliers are never created** from a document; an unmatched supplier name is reported as an issue.

## API (so far)

| Method | Path | Who |
|---|---|---|
| POST | `/auth/login`, `/auth/logout` · GET `/auth/me` | anyone |
| GET | `/suppliers?q=&category=&minRating=&active=&sort=&order=&page=` | manager, approver, org admin |
| GET | `/suppliers/compare?ids=a,b,c` | manager, approver, org admin |
| GET | `/suppliers/:id` (with quotation history and stats) | manager, approver, org admin |
| POST / PATCH | `/suppliers`, `/suppliers/:id` | manager, org admin |
| GET | `/purchase-requests?status=&priority=&department=&q=&mine=` | all org roles (employees see their own) |
| GET | `/purchase-requests/:id` (includes the actions the caller may take) | as above |
| POST / PATCH | `/purchase-requests`, `/purchase-requests/:id` (drafts only, requester only) | employee, manager, org admin |
| POST | `/purchase-requests/:id/transitions` `{ action, comment }` | depends on the action |

Purchase request lifecycle: `DRAFT → SUBMITTED → IN_REVIEW → AWAITING_APPROVAL → APPROVED → ORDERED`, with `reject` (comment required), `request_changes` (back to review) and `revise` (rejected back to draft). Nobody can approve or reject their own request.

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
- **The lifecycle is a pure function.** `decideTransition()` holds every rule (who, from which status, comment required, no self-approval) and is unit-tested without a database. The database update is conditional on the status it read, so two people acting at once cannot both win.
- **One transitions endpoint instead of one per action.** The UI asks the API which actions the current user may take and shows only those buttons.
- **No vector index yet.** Each organization has tens of policy chunks, so an exact pgvector scan is fast and always correct. An HNSW index would be added by migration at roughly 100k chunks.
- **Integer money arithmetic.** Quotation totals are computed in paise; a printed total that does not add up is recorded as an issue instead of being trusted.
- **Mock AI provider.** Tests never call a real model, so they are fast, free and repeatable.
- **SeaweedFS for file storage.** MinIO withdrew its public Docker images in September 2026. SeaweedFS speaks the same S3 API, so the storage code uses the standard AWS S3 client and could point at real S3 without changes.
- **Skipped: Langfuse.** It needs several extra containers, and the brief already requires our own AI usage log (tokens, cost, latency, failures), which the app records itself.
