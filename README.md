# ProcureAI

Multi-tenant, AI-powered procurement and supplier management platform.
Employees raise purchase requests, AI agents read supplier quotations, compare suppliers and check company policy, and a human approver always makes the final call before a purchase order is created.

> Status: work in progress. Step 1 (project skeleton and local infrastructure) is done.

## Stack

| Layer | Choice |
|---|---|
| Backend | Node.js, Express, TypeScript |
| Frontend | Next.js (App Router), TypeScript, Tailwind, shadcn/ui |
| Database | PostgreSQL 16 + pgvector (Prisma ORM) |
| AI | Google Gemini (free tier); a deterministic mock provider for tests |
| Orchestration | LangGraph.js, checkpointed to Postgres |
| Jobs | BullMQ + Redis (async workflows, retries) |
| File storage | MinIO (S3-compatible) |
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
pnpm infra:up                 # Postgres+pgvector, Redis, MinIO
pnpm dev:api                  # http://localhost:4000/health
pnpm test
```

## Decisions

Filled in as the build goes. So far:

- **PostgreSQL + pgvector instead of a separate vector database.** Policy chunks and their embeddings live next to the organization data, so every vector search can filter by `organization_id` in the same SQL query. Tenant isolation in retrieval is enforced by the database, not by hoping the app remembers to filter.
- **Permissions in a shared package.** The role-to-permission matrix lives in `packages/shared`. The API enforces it on every route; the web app uses the same matrix only to hide buttons.
- **Environment validated at startup.** The API refuses to boot with a missing or malformed setting.
- **Mock AI provider.** Tests never call a real model, so they are fast, free and repeatable.
- **Skipped: Langfuse.** It needs several extra containers, and the brief already requires our own AI usage log (tokens, cost, latency, failures), which the app records itself.
