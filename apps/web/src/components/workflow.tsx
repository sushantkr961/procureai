"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, ShieldAlert } from "lucide-react";
import { api, type PolicyFinding, type Recommendation, type WorkflowRun } from "@/lib/api";
import { dateTime, duration, humanize, money, percent } from "@/lib/format";
import { Badge, Button, cn, ErrorNote, Field, StatusBadge, Textarea } from "./ui";

// ---------- stage timeline ----------

const STAGE_LABEL: Record<string, string> = {
  extract: "Read quotations",
  compare: "Compare suppliers",
  policy_check: "Check policy",
  await_approval: "Approver decision",
  draft_po: "Prepare purchase order",
  confirm_po: "Confirm purchase order",
};

export function StageTimeline({ run }: { run: WorkflowRun }) {
  return (
    <ol className="grid gap-0 sm:grid-cols-6">
      {run.stages.map((s, i) => {
        const ms = s.startedAt && s.finishedAt ? new Date(s.finishedAt).getTime() - new Date(s.startedAt).getTime() : null;
        const waitingForPerson = s.status === "RUNNING" && (s.name === "await_approval" || s.name === "confirm_po");
        return (
          <li key={s.name} className="relative border-l-2 border-line py-2 pl-3 sm:border-l-0 sm:border-t-2 sm:pl-0 sm:pr-3 sm:pt-3"
            style={{ borderColor: s.status === "SUCCEEDED" ? "var(--color-pass)" : s.status === "FAILED" ? "var(--color-fail)" : s.status === "RUNNING" ? "var(--color-carbon)" : undefined }}>
            <p className="text-xs text-muted">Step {i + 1}</p>
            <p className="text-sm font-medium leading-snug">{STAGE_LABEL[s.name] ?? s.name}</p>
            <p className="mt-0.5 text-xs text-muted">
              {waitingForPerson ? "Waiting for a person" : s.status === "SUCCEEDED" ? `Done${ms != null ? ` in ${duration(ms)}` : ""}` : humanize(s.status)}
              {s.attempts > 1 && ` (attempt ${s.attempts})`}
            </p>
            {s.error && <p className="mt-1 text-xs text-fail">{s.error}</p>}
          </li>
        );
      })}
    </ol>
  );
}

// ---------- recommendation: the score breakdown ----------

const SEGMENTS = [
  { key: "cost", label: "Cost", color: "var(--color-seg-cost)" },
  { key: "delivery", label: "Delivery", color: "var(--color-seg-delivery)" },
  { key: "paymentTerm", label: "Payment terms", color: "var(--color-seg-terms)" },
  { key: "performance", label: "Supplier performance", color: "var(--color-seg-performance)" },
] as const;

export function RecommendationView({ rec, budget }: { rec: Recommendation; budget: number }) {
  const top = rec.recommended;
  return (
    <div className="space-y-6">
      {top && (
        <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
          <div>
            <p className="text-sm text-muted">Recommended supplier</p>
            <p className="text-2xl font-semibold tracking-tight">{top.supplierName}</p>
            <p className="mt-1 max-w-[70ch] text-ink">{rec.narrative.summary}</p>
            {rec.narrativeSource === "template" && (
              <p className="mt-1 text-xs text-muted">Explanation generated from the comparison data (the AI explanation did not match the numbers and was discarded).</p>
            )}
          </div>
          <dl className="grid grid-cols-3 gap-6 text-right">
            <div><dt className="text-xs text-muted">Total</dt><dd className="text-lg font-semibold">{money(top.total)}</dd></div>
            <div><dt className="text-xs text-muted">Budget</dt><dd className={cn("text-lg font-semibold", rec.withinBudget === false && "text-fail")}>{money(budget)}</dd></div>
            <div><dt className="text-xs text-muted">Below highest</dt><dd className="text-lg font-semibold text-pass">{money(rec.savingsVsHighest)}</dd></div>
          </dl>
        </div>
      )}

      <div>
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-muted" aria-label="Score weights">
          {SEGMENTS.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
              {s.label} {percent(rec.weights[s.key])}
            </span>
          ))}
        </div>
        <ul className="space-y-4">
          {rec.ranked.map((q) => (
            <li key={q.quotationId} className={cn("rounded-md border p-4", q.rank === 1 ? "border-carbon/40 bg-carbon-soft/40" : "border-line")}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">
                  <span className="mr-2 text-muted">#{q.rank}</span>
                  {q.supplierName}
                </p>
                <p className="text-sm">
                  <span className="text-muted">Score </span>
                  <span className="font-semibold">{q.score.toFixed(1)}</span>
                  <span className="text-muted"> / 100, {money(q.total)}{q.deliveryDays != null && `, ${q.deliveryDays} days`}</span>
                </p>
              </div>
              {/* Each segment's width is its weighted contribution to the score. */}
              <div className="mt-2 flex h-3 w-full overflow-hidden rounded-sm bg-paper" role="img"
                aria-label={SEGMENTS.map((s) => `${s.label} ${q.breakdown[s.key].toFixed(0)} of 100`).join(", ")}>
                {SEGMENTS.map((s) => (
                  <div key={s.key} style={{ width: `${q.breakdown[s.key] * rec.weights[s.key]}%`, background: s.color }} title={`${s.label}: ${q.breakdown[s.key].toFixed(0)}/100`} />
                ))}
              </div>
              <ul className="mt-3 grid gap-x-6 gap-y-1 text-sm text-muted sm:grid-cols-2">
                {q.reasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
              {q.warnings.length > 0 && (
                <ul className="mt-2 space-y-1">
                  {q.warnings.map((w) => (
                    <li key={w} className={cn("flex gap-1.5 text-sm", /instructions aimed/.test(w) ? "text-fail" : "text-warn")}>
                      {/instructions aimed/.test(w) ? <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
                      {w}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        {rec.excluded.length > 0 && (
          <div className="mt-4 text-sm">
            <p className="font-medium">Not ranked</p>
            <ul className="text-muted">
              {rec.excluded.map((e) => <li key={e.quotationId}>{e.supplierName}: {e.reason}</li>)}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- policy findings ----------

export function PolicyFindings({ findings, overall, requiredApprovals }: { findings: PolicyFinding[]; overall: string; requiredApprovals: string | null }) {
  const [open, setOpen] = useState<number | null>(null);
  if (overall === "NO_POLICY_FOUND") return <p className="text-muted">No policy documents are indexed for this organization yet.</p>;
  return (
    <div className="space-y-3">
      {requiredApprovals && <p className="text-sm"><span className="text-muted">Required approvals: </span>{requiredApprovals}</p>}
      <ul className="divide-y divide-line rounded-md border border-line">
        {findings.map((f, i) => (
          <li key={i}>
            <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}
              className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-paper">
              <StatusBadge status={f.status} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{f.rule}</span>
                <span className="block text-sm text-muted">{f.explanation}</span>
              </span>
              <span className="shrink-0 text-xs text-muted">{f.citations.length} source{f.citations.length === 1 ? "" : "s"}</span>
              <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted transition-transform", open === i && "rotate-180")} aria-hidden />
            </button>
            {open === i && (
              <div className="space-y-2 bg-paper/60 px-4 pb-4 pt-1">
                {f.citations.length === 0 && <p className="text-sm text-warn">No retrieved passage supports this finding, so it is marked unverified.</p>}
                {f.citations.map((c) => (
                  <blockquote key={c.ref} className="border-l-2 border-carbon pl-3 text-sm">
                    <p className="font-medium">{c.documentTitle}{c.heading && ` › ${c.heading}`}</p>
                    <p className="whitespace-pre-line text-muted">{c.excerpt}</p>
                  </blockquote>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- approver decision ----------

export function DecisionPanel({ run, onDone }: { run: WorkflowRun; onDone: () => void }) {
  const rec = run.recommendation!;
  const [selected, setSelected] = useState(rec.recommended?.quotationId ?? "");
  const [comment, setComment] = useState("");
  const overriding = selected !== rec.recommended?.quotationId;
  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject" | "request_changes") =>
      api.post(`/workflows/${run.id}/decision`, { decision, comment: comment.trim() || undefined, ...(decision === "approve" && { selectedQuotationId: selected }) }),
    onSuccess: onDone,
  });

  return (
    <div className="rounded-lg border-2 border-carbon/30 bg-sheet p-5">
      <h3 className="font-semibold">Your decision</h3>
      <p className="text-sm text-muted">Approving prepares a purchase order for the procurement team to confirm. Nothing is ordered yet.</p>
      <fieldset className="mt-4 space-y-2">
        <legend className="mb-1 text-sm font-medium">Quotation to approve</legend>
        {rec.ranked.map((q) => (
          <label key={q.quotationId} className={cn("flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm", selected === q.quotationId ? "border-carbon bg-carbon-soft/50" : "border-line")}>
            <input type="radio" name="quote" value={q.quotationId} checked={selected === q.quotationId} onChange={() => setSelected(q.quotationId)} className="accent-[var(--color-carbon)]" />
            <span className="flex-1 font-medium">{q.supplierName}</span>
            <span>{money(q.total)}</span>
            {q.rank === 1 && <Badge tone="carbon">Recommended</Badge>}
          </label>
        ))}
      </fieldset>
      <div className="mt-4">
        <Field label="Comment" hint={overriding ? "Required: explain why you are choosing a different supplier than recommended." : "Required to reject or request changes."}>
          <Textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} />
        </Field>
      </div>
      <div className="mt-4"><ErrorNote error={decide.error} /></div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="approve" busy={decide.isPending && decide.variables === "approve"} disabled={decide.isPending || (overriding && !comment.trim())} onClick={() => decide.mutate("approve")}>
          <Check className="h-4 w-4" aria-hidden /> Approve {overriding ? "selected quotation" : "recommendation"}
        </Button>
        <Button variant="secondary" disabled={decide.isPending || !comment.trim()} busy={decide.isPending && decide.variables === "request_changes"} onClick={() => decide.mutate("request_changes")}>
          Request changes
        </Button>
        <Button variant="danger" disabled={decide.isPending || !comment.trim()} busy={decide.isPending && decide.variables === "reject"} onClick={() => decide.mutate("reject")}>
          Reject request
        </Button>
      </div>
    </div>
  );
}

// ---------- purchase order confirmation ----------

export function ConfirmPurchaseOrder({ run, onDone }: { run: WorkflowRun; onDone: () => void }) {
  const p = run.pendingAction!.preview as {
    supplier: { name: string };
    total: number;
    deliveryDays: number | null;
    paymentTerms: string | null;
    approvalComment: string | null;
    policyReferences: string[];
  };
  const [comment, setComment] = useState("");
  const confirm = useMutation({
    mutationFn: (ok: boolean) => api.post(`/workflows/${run.id}/confirm-purchase-order`, { confirm: ok, comment: comment.trim() || undefined }),
    onSuccess: onDone,
  });
  return (
    <div className="rounded-lg border-2 border-pass/30 bg-sheet p-5">
      <h3 className="font-semibold">Confirm purchase order</h3>
      <p className="text-sm text-muted">The request is approved. The AI prepared this purchase order; it is created only when you confirm.</p>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">Supplier</dt><dd className="font-medium">{p.supplier.name}</dd></div>
        <div><dt className="text-muted">Total</dt><dd className="font-medium">{money(p.total)}</dd></div>
        <div><dt className="text-muted">Delivery</dt><dd className="font-medium">{p.deliveryDays != null ? `${p.deliveryDays} days` : "—"}</dd></div>
        <div><dt className="text-muted">Payment</dt><dd className="font-medium">{p.paymentTerms ?? "—"}</dd></div>
      </dl>
      {p.policyReferences.length > 0 && <p className="mt-3 text-sm text-muted">Policy references: {p.policyReferences.join("; ")}</p>}
      <div className="mt-4"><Field label="Comment (optional)"><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field></div>
      <div className="mt-4"><ErrorNote error={confirm.error} /></div>
      <div className="mt-4 flex gap-2">
        <Button variant="approve" busy={confirm.isPending && confirm.variables === true} disabled={confirm.isPending} onClick={() => confirm.mutate(true)}>Create purchase order</Button>
        <Button variant="secondary" busy={confirm.isPending && confirm.variables === false} disabled={confirm.isPending} onClick={() => confirm.mutate(false)}>Don’t create</Button>
      </div>
    </div>
  );
}

// ---------- the whole AI panel ----------

export function WorkflowPanel({ run, budget }: { run: WorkflowRun; budget: number }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries();
  const retry = useMutation({ mutationFn: () => api.post(`/workflows/${run.id}/retry`), onSuccess: refresh });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {/* The run status stays AWAITING_APPROVAL at both human steps; name the one it is on. */}
          {run.status === "AWAITING_APPROVAL" && run.stages.some((st) => st.name === "confirm_po" && st.status === "RUNNING") ? (
            <Badge tone="warn">Waiting for procurement to confirm</Badge>
          ) : (
            <StatusBadge status={run.status} />
          )}
          {(run.status === "QUEUED" || run.status === "RUNNING") && <span className="text-sm text-muted">The AI is working; this updates automatically.</span>}
        </div>
        {run.allowedActions.includes("retry") && (
          <Button variant="secondary" busy={retry.isPending} onClick={() => retry.mutate()}>Retry from the failed step</Button>
        )}
      </div>
      <StageTimeline run={run} />
      {run.error && <ErrorNote error={new Error(run.error)} />}
      <ErrorNote error={retry.error} />

      {run.allowedActions.includes("confirm_po") && run.pendingAction && <ConfirmPurchaseOrder run={run} onDone={refresh} />}
      {run.pendingAction?.status === "CONFIRMED" && (
        <p className="rounded-md border border-pass/25 bg-pass-soft px-3 py-2 text-sm text-pass">
          Purchase order {(run.pendingAction.result as { number?: string } | null)?.number ?? ""} created.
        </p>
      )}

      {run.recommendation && (
        <div className={cn("grid gap-6", run.allowedActions.includes("decide") && "xl:grid-cols-[1fr_380px]")}>
          <div className="space-y-6">
            <RecommendationView rec={run.recommendation} budget={budget} />
            {run.policyFindings && (
              <div>
                <h3 className="mb-2 font-semibold">Policy check</h3>
                <PolicyFindings {...run.policyFindings} />
              </div>
            )}
          </div>
          {run.allowedActions.includes("decide") && <div className="xl:sticky xl:top-6 xl:self-start"><DecisionPanel run={run} onDone={refresh} /></div>}
        </div>
      )}
    </div>
  );
}

export const runUpdatedAt = (run: WorkflowRun) => dateTime(run.stages.map((s) => s.finishedAt ?? s.startedAt).filter(Boolean).sort().pop() ?? null);
