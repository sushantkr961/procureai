"use client";

import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookText, Send, Upload } from "lucide-react";
import { api, qs, type DocumentInfo } from "@/lib/api";
import { date } from "@/lib/format";
import { useCan } from "@/components/session";
import { Badge, Button, ErrorNote, Loading, PageHeader, Section, StatusBadge, Textarea } from "@/components/ui";

type Answer = {
  answer: string;
  sources: string[];
  steps: { tool: string; status: string; message?: string }[];
  pendingActions: { id: string; tool: string; preview: unknown }[];
};

const TOOL_LABEL: Record<string, string> = {
  search_policies: "Searched knowledge base",
  get_supplier_info: "Looked up supplier",
  prepare_purchase_order: "Prepared purchase order",
};

function Assistant() {
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<{ q: string; a: Answer }[]>([]);
  const ask = useMutation({
    mutationFn: (q: string) => api.post<Answer>("/assistant/ask", { question: q }),
    onSuccess: (a, q) => {
      setHistory((h) => [{ q, a }, ...h]);
      setQuestion("");
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim().length >= 3) ask.mutate(question.trim());
  };

  return (
    <Section title="Ask about procurement policy" description="Answers come only from your organization's policies, with sources.">
      <form onSubmit={submit} className="flex gap-2">
        <Textarea
          rows={2}
          aria-label="Your question"
          placeholder="e.g. How many quotations do we need above INR 5 lakh?"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
        />
        <Button type="submit" busy={ask.isPending} aria-label="Ask"><Send className="h-4 w-4" aria-hidden /></Button>
      </form>
      <div className="mt-3"><ErrorNote error={ask.error} /></div>
      <div className="mt-4 space-y-5">
        {history.map(({ q, a }, i) => (
          <article key={i} className="space-y-2 border-t border-line pt-4">
            <p className="font-medium">{q}</p>
            <p className="max-w-[70ch] whitespace-pre-line">{a.answer}</p>
            {a.sources.length > 0 && (
              <ul className="space-y-1 text-sm text-muted">
                {a.sources.map((s) => <li key={s} className="flex items-start gap-1.5"><BookText className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{s}</li>)}
              </ul>
            )}
            {a.steps.length > 0 && (
              <p className="flex flex-wrap gap-1.5 text-xs">
                {a.steps.map((s, j) => (
                  <Badge key={j} tone={s.status === "ok" ? "neutral" : s.status === "pending_confirmation" ? "warn" : "fail"}>
                    {TOOL_LABEL[s.tool] ?? s.tool}{s.status === "denied" && " (not permitted)"}{s.status === "pending_confirmation" && " (needs confirmation)"}
                  </Badge>
                ))}
              </p>
            )}
          </article>
        ))}
      </div>
    </Section>
  );
}

/** One shelf of the knowledge base: policies and guidelines, or historical contracts. */
function KnowledgeShelf({ kind, title, description, uploadLabel }: { kind: "POLICY" | "CONTRACT"; title: string; description: string; uploadLabel: string }) {
  const qc = useQueryClient();
  const canManage = useCan("policy:manage");
  const file = useRef<HTMLInputElement>(null);
  const docs = useQuery({
    queryKey: ["knowledge", kind],
    queryFn: () => api.get<{ documents: DocumentInfo[] }>(`/documents${qs({ kind })}`),
    // Newly uploaded documents are indexed in the background.
    refetchInterval: (q) => (q.state.data?.documents.some((d) => !d.chunkCount) ? 2000 : false),
  });
  const upload = useMutation({
    mutationFn: async (f: File) => {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", f);
      return api.post("/documents", form);
    },
    onSettled: () => {
      if (file.current) file.current.value = "";
      qc.invalidateQueries({ queryKey: ["knowledge", kind] });
    },
  });

  return (
    <Section
      title={title}
      description={description}
      actions={canManage && (
        <>
          <input ref={file} type="file" accept=".pdf,.txt,.md" className="sr-only" aria-label={uploadLabel} onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          <Button variant="secondary" busy={upload.isPending} onClick={() => file.current?.click()}><Upload className="h-4 w-4" aria-hidden /> {uploadLabel}</Button>
        </>
      )}
    >
      <ErrorNote error={upload.error} />
      {docs.isLoading ? <Loading /> : docs.data?.documents.length === 0 ? (
        <p className="py-2 text-sm text-muted">Nothing uploaded yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {docs.data?.documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <a href={`/api/documents/${d.id}/file`} className="block truncate font-medium hover:text-carbon hover:underline">{d.title}</a>
                <span className="text-xs text-muted">Added {date(d.createdAt)}</span>
              </span>
              {d.chunkCount ? <span className="shrink-0 text-xs text-muted">{d.chunkCount} {d.chunkCount === 1 ? "passage" : "passages"} indexed</span> : <StatusBadge status="RUNNING" />}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export default function PoliciesPage() {
  // Contracts hold negotiated prices, so only roles that see every request see them.
  const canSeeContracts = useCan("pr:view_all");
  return (
    <>
      <PageHeader title="Policies & assistant" description="The knowledge base the AI checks every purchase against, and an assistant that answers from it with sources." />
      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <Assistant />
        <div className="space-y-6">
          <KnowledgeShelf kind="POLICY" title="Policies and guidelines" description="Procurement policies and internal buying guidelines." uploadLabel="Upload policy or guideline" />
          {canSeeContracts && (
            <KnowledgeShelf kind="CONTRACT" title="Historical contracts" description="Signed rate contracts and agreements. Searchable by procurement roles only." uploadLabel="Upload contract" />
          )}
        </div>
      </div>
    </>
  );
}
