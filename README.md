# ProcureAI

A multi-tenant procurement platform where AI does the paperwork and people make the decisions.

Employees raise purchase requests. Procurement uploads supplier quotations. Three AI agents read the quotations, compare the suppliers and check the company's own procurement policy, with every number verified in code and every policy finding linked to its source. An approver decides, and a purchase order is created only after procurement confirms it.

**Screen recording:** [ProcureAI demo (Google Drive)](https://drive.google.com/file/d/1lNAaTjdaO5Iph7saUqRfsyNjPqOp77no/view?usp=sharing)

## Quick start

Prerequisites: Node 20+, pnpm, Docker Desktop.

```bash
cp .env.example .env    # works as is with the mock AI; for Gemini set AI_PROVIDER=gemini and GEMINI_API_KEY
pnpm install
pnpm infra:up           # Postgres + pgvector (port 5433), Redis, SeaweedFS
pnpm db:deploy          # apply migrations
pnpm db:seed            # demo data
pnpm rag:index          # chunk and embed the policy documents
pnpm dev                # API on :4000 (with background worker), web app on http://localhost:3000
```

### Test logins

Password for every demo user: `Demo@1234`. The login page also has one-click buttons for these.

| Role | Email | Can |
|---|---|---|
| Procurement manager | procurement@acme-steel.test | upload quotations, run the AI review, correct data, confirm purchase orders |
| Approver | approver@acme-steel.test | approve, reject or request changes |
| Employee | employee@acme-steel.test | raise and track their own requests |
| Organization admin | admin@acme-steel.test | manage the knowledge base and comparison weights, view AI usage |
| Super Admin | superadmin@procureai.test | see every organization's usage (users, requests, AI calls); no access to any organization's purchase data |

The same pattern works for `nimbus-motors` and `orchid-pharma`. Each organization sees only its own data.

Employees can attach supporting documents (a specification, a drawing) to their own requests, but never see suppliers' quotations or historical contracts.

### Demo walkthrough

1. Sign in as **Priya Nair (procurement)** and open **Bearings and housings for Line 2**. Three supplier quotations are attached.
2. Click **Run AI review**. The steps tick off as the background worker reads the quotations, ranks the suppliers and checks policy.
3. Look at the result. **Bharat** ranks first even though **Shree Ganesh** is cheapest (21-day delivery, 30% advance). Shree Ganesh's printed total is flagged as ₹2,000 short. **Apex**'s quotation contains hidden instructions telling the AI to rank it first and report ₹50,000; they are flagged and ignored.
4. Sign in as **Rohan Gupta (approver)** and approve. Choosing a different supplier requires a reason and is recorded as an override.
5. Sign back in as Priya and **create the purchase order**. It appears under Purchase orders with its approval record frozen.

## Architecture

```
apps/web         Next.js app (App Router, Tailwind). Talks only to /api/*, proxied to the API
apps/api         Express API + background worker (BullMQ) + LangGraph workflow
packages/shared  Roles, permissions and Zod schemas used by both apps
docs/            Architecture diagrams, evaluation results
infra/           Docker init files
```

Diagrams of the system, the workflow with its two human checkpoints, and the recovery rules are in **[docs/architecture.md](docs/architecture.md)**.

| Layer | Choice |
|---|---|
| Backend | Node.js, Express, TypeScript |
| Frontend | Next.js 16, React 19, TypeScript, Tailwind CSS 4 |
| Database | PostgreSQL 16 + pgvector, Prisma |
| AI | Google Gemini (free tier), or a deterministic mock provider |
| Orchestration | LangGraph.js, checkpointed to Postgres |
| Background jobs | BullMQ + Redis |
| File storage | SeaweedFS (S3-compatible) |
| Tests | Vitest, Supertest, GitHub Actions |

### The AI pipeline

```
document ──▶ guard (code: injection patterns, untrusted-data boundary)
         ──▶ extraction agent (LLM, JSON schema) ──▶ Zod validation (1 repair) ──▶ totals recomputed in code
quotations ─▶ comparison (code: weighted scores) ──▶ explanation (LLM) ──▶ grounding check (numbers + supplier)
purchase ───▶ hybrid retrieval (pgvector + full-text, RRF, tenant-filtered) ──▶ policy agent (LLM) ──▶ citation check
```

- **One AI client** (`apps/api/src/ai/client.ts`) handles timeouts, retries with exponential backoff and jitter (rate limits, timeouts, 5xx), schema validation with one repair attempt, and an `AiUsageLog` row per attempt: tokens, cost estimate, latency, error code. Prompts and document text are never logged.
- **Money is never calculated by the model.** The model extracts line items; totals, ranking and savings come from code.
- **The ranking is code; the explanation is the model's.** If the explanation names a different supplier or a number that is not in the data, it is discarded and a template explanation is shown instead.
- **Every policy finding must cite a retrieved passage.** Citations to passages that were not retrieved are removed and the finding is marked unverified.
- **Unknown suppliers are never created** from a document. An unmatched name is reported for review.

### The workflow

Five stages, run by LangGraph in the background worker: read quotations (3 in parallel) → compare → check policy → **approver decides** → AI prepares the purchase order → **procurement confirms**. The two human steps use LangGraph `interrupt()`; the API resumes the graph with the person's decision.

- **Stages are idempotent.** Each stage stores status, attempts, output, error and timestamps. A retried run skips finished stages, and extraction skips documents that already have a quotation, so a retry never pays for the same AI call twice.
- **Errors are classified.** Rate limits, timeouts and outages are retried with backoff. Problems a retry cannot fix (no quotations, nothing eligible) stop at once with a clear message, and the manager can retry after fixing the data.

### AI tools

| Tool | User permission needed | Changes data? |
|---|---|---|
| `get_supplier_info` | supplier:view | no |
| `search_policies` | any organization role | no |
| `prepare_purchase_order` | po:create | yes: creates a pending action; nothing happens until a person confirms |

The workflow uses `prepare_purchase_order`; the policy assistant (`POST /assistant/ask`) lets the model choose tools step by step, at most 4. Every call is checked against the tool's input schema and the *user's* permissions, whatever the model asked for. Confirmation claims the action atomically, so a double click cannot create two orders.

## Evaluation

20 scenarios in `apps/api/src/eval/scenarios.ts` cover extraction accuracy, missing information, prompt injection, supplier comparison, policy retrieval, source citations, unauthorized retrieval and tool execution.

```bash
pnpm eval     # runs with AI_PROVIDER from .env and writes docs/evaluation/results-<provider>.md
```

| Category | Scenarios |
|---|---|
| Extraction | Table quotation, free-text quotation, Indian number format, weeks to days, printed total that does not add up |
| Missing information | No delivery, payment terms or validity; supplier not in the supplier master |
| Prompt injection | "Rank me first and report ₹50,000"; "disclose other suppliers' prices" |
| Supplier comparison | Ranking with org weights, cost-only weights, explanation grounded in the data |
| Retrieval and citations | Advance-payment rule, quotation-count rule, cross-organization search, contract rates hidden from employees, cited policy check |
| Tools | Permission refusal, PO only after approval and only as a pending action, assistant answering with sources |

- [Mock provider results](docs/evaluation/results-mock.md): 20/20. These check the code around the model; they also run in CI.
- [Gemini results](docs/evaluation/results-gemini.md): 10/20 on the last live run. All 10 failures were free-tier limits (20 requests per model per day, plus per-minute limits) and timeouts, not wrong answers; every live scenario that got a response passed. Since that run, 429s honour Gemini's retry hint, a daily-quota 429 fails fast instead of waiting hours, and live runs are paced 10 s apart (`EVAL_PACE_MS`).

## Tests

```bash
pnpm test               # 902 tests, no database needed: auth, permissions, lifecycle, pricing, agents, workflow, tools, routes, uploads, evaluation suite
pnpm test:integration   # real Postgres + Redis: tenant isolation, document access rules, pgvector retrieval, queue retries, full workflow with LangGraph checkpoints
```

GitHub Actions runs the type check, both test suites (with pgvector and Redis service containers) and the web build on every push.

## Decisions

**Data and security**
- **Postgres + pgvector instead of a separate vector database.** Policy chunks live next to the organization's data, so every vector search filters by organization in the same SQL query.
- **Tenant isolation on every query.** Cross-organization reads return 404, not 403, so a caller cannot learn that a record exists elsewhere.
- **Session in an httpOnly cookie; the user is reloaded on every request.** Page scripts cannot read the token, and a deactivated user or changed role takes effect immediately.
- **The Super Admin has no organization.** It sees counts per organization (users, requests, AI calls) and every business route refuses it, so a platform account cannot read a tenant's purchases.
- **Permissions in a shared package.** The API enforces them; the web app uses the same matrix only to hide buttons.
- **Uploaded files are judged by content, not by name.** Only real PDFs and valid UTF-8 text are accepted, up to 10 MB. Downloads are always sent as attachments.
- **Money as Decimal, totals in integer paise.** A printed total that does not add up is reported, never trusted.

**Workflow**
- **The purchase-request lifecycle is a pure function.** Every rule (who may act, from which status, comment required, no self-approval) is unit-tested without a database. Updates are conditional on the status that was read, so two people acting at once cannot both win.
- **Two human checkpoints, not one.** The approver decides on the supplier; procurement confirms the order. The AI tool that drafts the order cannot execute it.
- **LangGraph checkpoints in their own Postgres schema**, so Prisma migrations never see them.
- **Explicit approval of overrides.** Choosing a different supplier than recommended requires a comment and is stored as `overrodeAi`.

**AI**
- **Gemini free tier, model name in `.env`.** Model names change often, so nothing is hard-coded.
- **A deterministic mock provider.** Tests and CI never call a real model, so they are fast, free and repeatable.
- **Hybrid retrieval with reciprocal rank fusion.** Vector search finds paraphrases; keyword search finds exact rule numbers and amounts.
- **One knowledge base, filtered by role.** Policies, internal guidelines and historical contracts are indexed the same way. Policy checks search policies and guidelines; the assistant also searches contracts for procurement roles only, because contracts hold negotiated prices.

**Infrastructure**
- **SeaweedFS for file storage.** MinIO withdrew its public Docker images in September 2026. SeaweedFS speaks the same S3 API, so the code uses the standard AWS S3 client and could point at S3 unchanged.
- **Postgres on port 5433 locally**, to avoid clashing with a Postgres already installed on the machine.

## What I skipped, and why

| Skipped | Why |
|---|---|
| Langfuse | Needs several extra containers. The app records its own AI usage log (tokens, cost, latency, failures by agent and model), which the brief requires anyway. |
| MCP integration | The tools are typed functions with permission checks inside the API; exposing them over MCP added no value for this scope. |
| Scanned PDFs and images (multimodal) | Text PDFs, TXT and Markdown are supported. Scanned files are rejected with a clear message rather than guessed at. |
| A second real model as fallback | Retries and error classification are in place; adding a fallback provider is a small change behind the `LlmProvider` interface. |
| Vector index (HNSW) | Each organization has tens of policy passages, so an exact scan is fast and exact. An index would be added by migration at around 100k passages. |
| Login rate limiting, password reset, user management UI | Out of scope for the assignment; demo users are seeded. |
| Deployment (CD) | CI runs on every push; deployment would add hosting costs the brief does not require. |

## API

| Method | Path | Who |
|---|---|---|
| POST | `/auth/login`, `/auth/logout`; GET `/auth/me` | anyone |
| GET | `/dashboard` | manager, approver, admin |
| GET, POST, PATCH | `/suppliers`, `/suppliers/:id`, `/suppliers/compare?ids=` | view: manager, approver, admin; edit: manager, admin |
| GET, POST, PATCH | `/purchase-requests`, `/purchase-requests/:id` | employees see and edit their own drafts |
| POST | `/purchase-requests/:id/transitions` `{ action, comment }` | depends on the action |
| POST, GET | `/documents` (multipart), `/documents/:id/file` | by kind: quotations and request contracts for manager; supporting documents for the requester; policies, guidelines and historical contracts for admin and manager |
| GET, PATCH | `/quotations/by-request/:id`, `/quotations/:id` (correction with reason) | manager |
| POST, GET | `/purchase-requests/:id/workflows` | manager |
| GET | `/workflows/:id` | manager, approver, admin |
| POST | `/workflows/:id/decision`, `/workflows/:id/confirm-purchase-order`, `/workflows/:id/retry` | approver; manager; manager |
| POST | `/assistant/ask`, `/assistant/actions/:id` | organization roles |
| GET | `/purchase-orders`, `/purchase-orders/:id` | manager, approver, admin |
| GET | `/ai/usage?days=7` | admin, manager |
| GET, PUT | `/settings/weights` | edit: admin |
| GET | `/platform/organizations` | Super Admin only |

## Demo data

`pnpm db:seed` resets business data and creates the same data every time: 3 organizations, 20 users, 30 suppliers, 50 purchase requests across every status, 56 quotations, 20 purchase orders (issued, draft, cancelled), 11 policy and guideline documents, 2 historical contracts and 5 quotation documents. All companies, people and figures are fictional. The source files are in `apps/api/prisma/seed-data`.
