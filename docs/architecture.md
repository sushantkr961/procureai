# Architecture

## System

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js web app<br/>(role-aware screens)"]
  end

  subgraph API["Express API (TypeScript)"]
    AUTH["Auth: JWT in httpOnly cookie<br/>role permissions + tenant scope"]
    MOD["Suppliers · Purchase requests<br/>Documents · Quotations · Orders<br/>Dashboard · AI usage"]
    WFS["Workflow service<br/>start · decide · confirm · retry"]
    ASSIST["Assistant<br/>(tool calling, max 4 steps)"]
  end

  subgraph Worker["Background worker (BullMQ)"]
    GRAPH["LangGraph workflow"]
    IDX["Policy indexer"]
  end

  subgraph Data
    PG[("PostgreSQL 16<br/>+ pgvector<br/>(schema public: app data,<br/>schema langgraph: checkpoints)")]
    REDIS[("Redis<br/>job queue")]
    S3[("SeaweedFS<br/>S3 file storage")]
  end

  GEMINI["Google Gemini<br/>(or mock provider)"]

  UI -- "/api/* proxied" --> AUTH --> MOD
  AUTH --> WFS
  AUTH --> ASSIST
  MOD -- "uploads" --> S3
  MOD -- "policy uploaded" --> REDIS
  WFS -- "enqueue run / resume" --> REDIS
  REDIS --> GRAPH
  REDIS --> IDX
  GRAPH --> PG
  IDX --> PG
  MOD --> PG
  GRAPH -- "AI client: timeouts, retries,<br/>schema validation, usage log" --> GEMINI
  ASSIST --> GEMINI
  IDX -- "embeddings" --> GEMINI
```

## Workflow, agents, tools and human approval

```mermaid
flowchart TD
  START(["Procurement manager clicks<br/>Run AI review"]) --> Q["Job queued (BullMQ)<br/>3 attempts, exponential backoff"]
  Q --> EX

  subgraph G["LangGraph state machine (checkpointed in Postgres)"]
    EX["1. Extraction agent<br/>3 documents in parallel"]
    CMP["2. Comparison<br/>code ranks with org weights<br/>LLM explains, explanation verified"]
    POL["3. Policy agent<br/>hybrid retrieval, cited findings"]
    APR{{"4. interrupt()<br/>Approver decides"}}
    DPO["5. prepare_purchase_order tool<br/>creates a PendingAction only"]
    CPO{{"6. interrupt()<br/>Procurement confirms"}}
    SKIP["Skip remaining steps"]
  end

  EX --> CMP --> POL --> APR
  APR -- approve --> DPO --> CPO
  APR -- "reject / request changes" --> SKIP --> END1(["Request rejected<br/>or back in review"])
  CPO -- confirm --> PO(["Purchase order created<br/>request ORDERED"])
  CPO -- "don't create" --> END2(["Run completed, no order"])

  POL -. "retrieval" .-> RAG["pgvector cosine + Postgres full-text<br/>fused with RRF, filtered to the caller's organization"]
```

## Checks done in code, not left to the model

| Where | Check |
|---|---|
| Extraction | Document wrapped as untrusted data with a random boundary; injection patterns detected in code |
| Extraction | Output validated against a Zod schema, one repair attempt, then failure |
| Extraction | Totals recomputed from line items in integer paise; printed totals that differ are reported |
| Extraction | Supplier must match the organization's supplier master; unknown suppliers are never created |
| Comparison | Ranking and savings computed in code; the model's explanation is discarded if it names another supplier or a number not in the data |
| Policy check | Every finding must cite a passage that was actually retrieved; otherwise it is marked unverified |
| Tools | Input validated, the *user's* permission checked; data-modifying tools only create a pending action that a person confirms |

## Stage persistence and recovery

Every stage writes status, attempts, output, error and timestamps to `WorkflowStage`.

| Situation | What happens |
|---|---|
| Gemini rate limit, timeout or 5xx | AI client retries with backoff; if still failing, the job fails and BullMQ retries it |
| Worker crashes mid-run | The job is retried; LangGraph resumes from the last checkpoint |
| Retry after a failure | Stages that succeeded return their stored output; extraction skips documents that already have a quotation |
| Permanent problem (no quotations, nothing eligible) | Marked as unrecoverable, not retried; the manager fixes the data and clicks Retry |
| Approver or manager is away | The run waits at `interrupt()`; nothing is held in memory |
