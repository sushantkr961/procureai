"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, FileText, ShieldAlert, Sparkles, Upload } from "lucide-react";
import type { PurchaseRequestAction } from "@procureai/shared";
import { api, qs, type DocumentInfo, type PurchaseRequestDetail, type Quotation, type WorkflowRun } from "@/lib/api";
import { date, dateTime, humanize, money, moneyExact } from "@/lib/format";
import { useCan } from "@/components/session";
import { Badge, Button, ErrorNote, Field, Input, Loading, PageHeader, Section, StatusBadge, Table, Td, Textarea, Th } from "@/components/ui";
import { WorkflowPanel } from "@/components/workflow";

const ACTION_LABEL: Record<PurchaseRequestAction, string> = {
  submit: "Submit for review",
  start_review: "Start review",
  send_for_approval: "Send for approval without AI",
  approve: "Approve",
  reject: "Reject",
  request_changes: "Request changes",
  revise: "Revise as draft",
};
const NEEDS_COMMENT: PurchaseRequestAction[] = ["reject", "request_changes"];

function LifecycleActions({ pr }: { pr: PurchaseRequestDetail }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState<PurchaseRequestAction | null>(null);
  const [comment, setComment] = useState("");
  const move = useMutation({
    mutationFn: (action: PurchaseRequestAction) => api.post(`/purchase-requests/${pr.id}/transitions`, { action, comment: comment.trim() || undefined }),
    onSuccess: () => {
      setPending(null);
      setComment("");
      qc.invalidateQueries();
    },
  });
  // Approve/reject of AI-reviewed requests happens in the AI panel; here only the plain lifecycle steps.
  const actions = pr.availableActions.filter((a) => !(pr.status === "AWAITING_APPROVAL" && ["approve", "reject", "request_changes"].includes(a)));
  if (actions.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button
            key={a}
            variant={a === "reject" ? "danger" : a === "submit" || a === "start_review" ? "primary" : "secondary"}
            busy={move.isPending && move.variables === a}
            onClick={() => (NEEDS_COMMENT.includes(a) ? setPending(a) : move.mutate(a))}
          >
            {ACTION_LABEL[a]}
          </Button>
        ))}
      </div>
      {pending && (
        <div className="flex max-w-xl flex-col gap-2 rounded-md border border-line bg-sheet p-3">
          <Field label={`Why ${pending === "reject" ? "reject" : "request changes"}?`}>
            <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button variant={pending === "reject" ? "danger" : "primary"} disabled={!comment.trim()} busy={move.isPending} onClick={() => move.mutate(pending)}>
              {ACTION_LABEL[pending]}
            </Button>
            <Button variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
          </div>
        </div>
      )}
      <ErrorNote error={move.error} />
    </div>
  );
}

function Documents({ pr }: { pr: PurchaseRequestDetail }) {
  const qc = useQueryClient();
  const canUpload = useCan("supplier:manage") && ["SUBMITTED", "IN_REVIEW"].includes(pr.status);
  const input = useRef<HTMLInputElement>(null);
  const docs = useQuery({
    queryKey: ["documents", pr.id],
    queryFn: () => api.get<{ documents: DocumentInfo[] }>(`/documents${qs({ purchaseRequestId: pr.id, kind: "QUOTATION" })}`),
  });
  const upload = useMutation({
    mutationFn: async (files: FileList) => {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.set("kind", "QUOTATION");
        form.set("purchaseRequestId", pr.id);
        form.set("file", file);
        await api.post("/documents", form);
      }
    },
    onSettled: () => {
      if (input.current) input.current.value = "";
      qc.invalidateQueries({ queryKey: ["documents", pr.id] });
    },
  });

  return (
    <Section
      title="Supplier quotations"
      description="PDF, TXT or Markdown, up to 10 MB each."
      actions={
        canUpload && (
          <>
            <input ref={input} type="file" multiple accept=".pdf,.txt,.md" className="sr-only" id="quote-upload" onChange={(e) => e.target.files?.length && upload.mutate(e.target.files)} />
            <Button variant="secondary" busy={upload.isPending} onClick={() => input.current?.click()}>
              <Upload className="h-4 w-4" aria-hidden /> Upload quotations
            </Button>
          </>
        )
      }
    >
      <ErrorNote error={upload.error} />
      {docs.isLoading ? (
        <Loading />
      ) : !docs.data?.documents.length ? (
        <p className="text-muted">{canUpload ? "Upload at least two supplier quotations, then run the AI review." : "No quotations attached."}</p>
      ) : (
        <ul className="divide-y divide-line">
          {docs.data.documents.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              <a href={`/api/documents/${d.id}/file`} className="min-w-0 flex-1 truncate font-medium hover:text-carbon hover:underline">{d.title}</a>
              <span className="text-muted">{Math.max(1, Math.round(d.sizeBytes / 1024))} KB</span>
              {d.status === "EXTRACTED" ? <Badge tone="pass">Read</Badge> : d.status === "NEEDS_REVIEW" ? <Badge tone="warn">Needs review</Badge> : d.status === "FAILED" ? <Badge tone="fail">Could not read</Badge> : <Badge>Not read yet</Badge>}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** Specifications, drawings or old invoices the requester attached. */
function SupportingDocuments({ pr }: { pr: PurchaseRequestDetail }) {
  const qc = useQueryClient();
  const canUpload = useCan("document:upload") && ["DRAFT", "SUBMITTED", "IN_REVIEW"].includes(pr.status);
  const input = useRef<HTMLInputElement>(null);
  const docs = useQuery({
    queryKey: ["supporting", pr.id],
    queryFn: () => api.get<{ documents: DocumentInfo[] }>(`/documents${qs({ purchaseRequestId: pr.id, kind: "SUPPORTING" })}`),
  });
  const upload = useMutation({
    mutationFn: async (files: FileList) => {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.set("kind", "SUPPORTING");
        form.set("purchaseRequestId", pr.id);
        form.set("file", file);
        await api.post("/documents", form);
      }
    },
    onSettled: () => {
      if (input.current) input.current.value = "";
      qc.invalidateQueries({ queryKey: ["supporting", pr.id] });
    },
  });

  if (!canUpload && !docs.isLoading && !docs.data?.documents.length) return null;
  return (
    <Section
      title="Supporting documents"
      description="Specifications, drawings or old invoices attached by the requester."
      actions={canUpload && (
        <>
          <input ref={input} type="file" multiple accept=".pdf,.txt,.md" className="sr-only" aria-label="Add supporting documents" onChange={(e) => e.target.files?.length && upload.mutate(e.target.files)} />
          <Button variant="secondary" busy={upload.isPending} onClick={() => input.current?.click()}><Upload className="h-4 w-4" aria-hidden /> Add files</Button>
        </>
      )}
    >
      <ErrorNote error={upload.error} />
      {docs.isLoading ? <Loading /> : !docs.data?.documents.length ? (
        <p className="text-sm text-muted">No supporting documents yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {docs.data.documents.map((d) => (
            <li key={d.id} className="flex items-center gap-3 py-2 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />
              <a href={`/api/documents/${d.id}/file`} className="min-w-0 flex-1 truncate font-medium hover:text-carbon hover:underline">{d.title}</a>
              <span className="text-muted">{Math.max(1, Math.round(d.sizeBytes / 1024))} KB</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function CorrectQuotation({ q, onClose }: { q: Quotation; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    deliveryDays: q.deliveryDays?.toString() ?? "",
    paymentTerms: q.paymentTerms ?? "",
    advancePaymentPercent: q.advancePaymentPercent?.toString() ?? "",
    comment: "",
  });
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/quotations/${q.id}`, {
        deliveryDays: form.deliveryDays === "" ? null : Number(form.deliveryDays),
        paymentTerms: form.paymentTerms || null,
        advancePaymentPercent: form.advancePaymentPercent === "" ? null : Number(form.advancePaymentPercent),
        comment: form.comment,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["quotations"] });
      onClose();
    },
  });
  return (
    <div className="grid gap-3 rounded-md border border-line bg-paper/60 p-3 sm:grid-cols-4">
      <Field label="Delivery (days)"><Input inputMode="numeric" value={form.deliveryDays} onChange={(e) => setForm({ ...form, deliveryDays: e.target.value })} /></Field>
      <Field label="Payment terms"><Input value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} /></Field>
      <Field label="Advance %"><Input inputMode="decimal" value={form.advancePaymentPercent} onChange={(e) => setForm({ ...form, advancePaymentPercent: e.target.value })} /></Field>
      <Field label="Reason for correction"><Input value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} placeholder="e.g. Confirmed by phone" /></Field>
      <div className="flex items-center gap-2 sm:col-span-4">
        <Button busy={save.isPending} disabled={form.comment.trim().length < 3} onClick={() => save.mutate()}>Save and mark verified</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <ErrorNote error={save.error} />
      </div>
      <p className="text-xs text-muted sm:col-span-4">Totals are recalculated from the line items. Run the AI review again afterwards to update the comparison.</p>
    </div>
  );
}

function Quotations({ pr }: { pr: PurchaseRequestDetail }) {
  const canCorrect = useCan("supplier:manage") && !["APPROVED", "ORDERED"].includes(pr.status);
  const [editing, setEditing] = useState<string | null>(null);
  const quotes = useQuery({
    queryKey: ["quotations", pr.id],
    queryFn: () => api.get<{ quotations: Quotation[] }>(`/quotations/by-request/${pr.id}`),
  });
  if (!quotes.data?.quotations.length) return null;
  return (
    <Section title="Extracted quotation data" description="What the AI read from each document. Totals are recalculated in code, not taken from the document.">
      <Table>
        <thead>
          <tr><Th>Supplier</Th><Th className="text-right">Total</Th><Th>Delivery</Th><Th>Payment</Th><Th>Checks</Th><Th /></tr>
        </thead>
        <tbody>
          {quotes.data.quotations.map((q) => (
            <Fragment key={q.id}>
              <tr>
                <Td>
                  <span className="font-medium">{q.supplier.name}</span>
                  <div className="text-xs text-muted">{q.items.length} line items{q.reference && `, ref ${q.reference}`}</div>
                </Td>
                <Td className="text-right">{moneyExact(q.total)}</Td>
                <Td>{q.deliveryDays != null ? `${q.deliveryDays} days` : "—"}</Td>
                <Td>{q.paymentTerms ?? "—"}{q.advancePaymentPercent ? <div className="text-xs text-warn">{q.advancePaymentPercent}% advance</div> : null}</Td>
                <Td>
                  <div className="flex flex-col items-start gap-1">
                    {q.suspiciousContent && <Badge tone="fail"><ShieldAlert className="h-3 w-3" aria-hidden /> Hidden instructions ignored</Badge>}
                    {q.isVerified ? <Badge tone="pass">Verified by reviewer</Badge> : q.issues.filter((i) => !/instructions aimed/.test(i)).map((i) => <Badge key={i} tone="warn">{i}</Badge>)}
                    {!q.suspiciousContent && !q.isVerified && q.issues.length === 0 && <Badge tone="pass">No issues</Badge>}
                  </div>
                </Td>
                <Td className="text-right">{canCorrect && <Button variant="ghost" onClick={() => setEditing(editing === q.id ? null : q.id)}>Correct</Button>}</Td>
              </tr>
              {editing === q.id && (
                <tr><td colSpan={6} className="border-b border-line p-3"><CorrectQuotation q={q} onClose={() => setEditing(null)} /></td></tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}

function AiReview({ pr }: { pr: PurchaseRequestDetail }) {
  const qc = useQueryClient();
  const canRun = useCan("ai:run");
  const runs = useQuery({
    queryKey: ["runs", pr.id],
    queryFn: () => api.get<{ runs: { id: string; status: string }[] }>(`/purchase-requests/${pr.id}/workflows`),
  });
  const latestId = runs.data?.runs[0]?.id;
  const run = useQuery({
    queryKey: ["run", latestId],
    enabled: !!latestId,
    queryFn: () => api.get<WorkflowRun>(`/workflows/${latestId}`),
    // Poll while the background worker is busy.
    refetchInterval: (q) => (q.state.data && ["QUEUED", "RUNNING"].includes(q.state.data.status) ? 1500 : false),
  });
  // When the run moves to a new status (e.g. RUNNING -> AWAITING_APPROVAL), the
  // worker has also changed the request status, the documents and the extracted
  // quotations, so reload those too instead of showing stale "Not read yet".
  const runStatus = run.data?.status;
  const lastStatus = useRef(runStatus);
  useEffect(() => {
    if (lastStatus.current && runStatus && lastStatus.current !== runStatus) {
      qc.invalidateQueries({ queryKey: ["request", pr.id] });
      qc.invalidateQueries({ queryKey: ["documents", pr.id] });
      qc.invalidateQueries({ queryKey: ["quotations", pr.id] });
    }
    lastStatus.current = runStatus;
  }, [runStatus, pr.id, qc]);
  const start = useMutation({
    mutationFn: () => api.post<WorkflowRun>(`/purchase-requests/${pr.id}/workflows`),
    onSuccess: () => qc.invalidateQueries(),
  });

  const canStart = canRun && pr.status === "IN_REVIEW" && (!run.data || ["COMPLETED", "CANCELLED"].includes(run.data.status));

  return (
    <Section
      title="AI review"
      description="Reads the quotations, ranks suppliers with your weights, checks company policy, then waits for an approver."
      actions={canStart && (
        <Button busy={start.isPending} onClick={() => start.mutate()}>
          <Sparkles className="h-4 w-4" aria-hidden /> {run.data ? "Run AI review again" : "Run AI review"}
        </Button>
      )}
    >
      <ErrorNote error={start.error} />
      {runs.isLoading || (latestId && run.isLoading) ? (
        <Loading />
      ) : !run.data ? (
        <p className="text-muted">
          {pr.status === "IN_REVIEW" ? "Not run yet." : pr.status === "SUBMITTED" ? "Start review on this request to run the AI." : "The AI review runs while a request is in review."}
        </p>
      ) : (
        <WorkflowPanel run={run.data} budget={pr.estimatedBudget} />
      )}
    </Section>
  );
}

export default function RequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const canSeeQuotes = useCan("pr:view_all");
  const pr = useQuery({ queryKey: ["request", id], queryFn: () => api.get<PurchaseRequestDetail>(`/purchase-requests/${id}`) });

  if (pr.isLoading) return <Loading />;
  if (pr.error) return <ErrorNote error={pr.error} />;
  const p = pr.data!;

  return (
    <>
      <Link href="/requests" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" aria-hidden /> Purchase requests
      </Link>
      <PageHeader
        title={p.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={p.status} />
            <span>{p.number}, raised by {p.requester.name} on {date(p.createdAt)}</span>
          </span>
        }
        actions={<LifecycleActions pr={p} />}
      />

      <div className="grid gap-6">
        <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
          <Section title="Items">
            <Table>
              <thead><tr><Th>Item</Th><Th className="text-right">Quantity</Th><Th className="text-right">Est. unit price</Th></tr></thead>
              <tbody>
                {p.items.map((i) => (
                  <tr key={i.id}>
                    <Td>{i.name}{i.specification && <div className="text-xs text-muted">{i.specification}</div>}</Td>
                    <Td className="text-right">{i.quantity} {i.unit}</Td>
                    <Td className="text-right">{money(i.estimatedUnitPrice)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {p.justification && <p className="mt-4 max-w-[70ch] text-sm text-muted">{p.justification}</p>}
          </Section>
          <dl className="grid content-start gap-4 rounded-lg border border-line bg-sheet p-5 text-sm">
            <div><dt className="text-muted">Budget</dt><dd className="text-lg font-semibold">{money(p.estimatedBudget)}</dd></div>
            <div><dt className="text-muted">Department</dt><dd className="font-medium">{p.department}</dd></div>
            <div><dt className="text-muted">Priority</dt><dd><StatusBadge status={p.priority} /></dd></div>
            <div><dt className="text-muted">Needed by</dt><dd className="font-medium">{date(p.expectedDeliveryDate)}</dd></div>
            {p.approvals.length > 0 && (
              <div>
                <dt className="text-muted">Decisions</dt>
                {p.approvals.map((a) => (
                  <dd key={a.id} className="mt-1">
                    <span className="font-medium">{humanize(a.decision)}</span> by {a.approver.name}, {dateTime(a.createdAt)}
                    {a.comment && <span className="block text-muted">“{a.comment}”</span>}
                  </dd>
                ))}
              </div>
            )}
          </dl>
        </div>

        <SupportingDocuments pr={p} />

        {canSeeQuotes && (
          <>
            <Documents pr={p} />
            <AiReview pr={p} />
            <Quotations pr={p} />
          </>
        )}
      </div>
    </>
  );
}
