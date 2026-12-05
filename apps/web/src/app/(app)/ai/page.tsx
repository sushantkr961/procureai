"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, qs } from "@/lib/api";
import { count, dateTime, duration, humanize, percent } from "@/lib/format";
import { useCan } from "@/components/session";
import { Badge, Button, ErrorNote, Field, Input, Loading, PageHeader, Section, Select, Table, Td, Th } from "@/components/ui";

type Usage = {
  since: string;
  byAgent: { agent: string; model: string; calls: number; failures: number; promptTokens: number; completionTokens: number; costUsd: number; avgLatencyMs: number }[];
  failuresByCode: Record<string, number>;
  recent: { at: string; agent: string; model: string; latencyMs: number; success: boolean; errorCode: string | null; tokens: number; workflowRunId: string | null }[];
};
type Weights = { cost: number; delivery: number; paymentTerm: number; performance: number };

const WEIGHT_LABEL: Record<keyof Weights, string> = { cost: "Total cost", delivery: "Delivery time", paymentTerm: "Payment terms", performance: "Supplier performance" };

function WeightsForm() {
  const qc = useQueryClient();
  const canEdit = useCan("settings:manage");
  const current = useQuery({ queryKey: ["weights"], queryFn: () => api.get<Weights>("/settings/weights") });
  const [w, setW] = useState<Record<keyof Weights, string> | null>(null);
  useEffect(() => {
    if (current.data && !w) setW(Object.fromEntries(Object.entries(current.data).map(([k, v]) => [k, String(Math.round(v * 100))])) as Record<keyof Weights, string>);
  }, [current.data, w]);
  const save = useMutation({
    mutationFn: () => api.put("/settings/weights", Object.fromEntries(Object.entries(w!).map(([k, v]) => [k, Number(v) / 100]))),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["weights"] }),
  });
  if (!w) return <Loading />;
  const sum = Object.values(w).reduce((s, v) => s + (Number(v) || 0), 0);

  return (
    <Section title="Supplier comparison weights" description="How much each factor counts when the AI ranks quotations. Must add up to 100%.">
      <div className="grid gap-4 sm:grid-cols-4">
        {(Object.keys(WEIGHT_LABEL) as (keyof Weights)[]).map((k) => (
          <Field key={k} label={WEIGHT_LABEL[k]}>
            <div className="flex items-center gap-2">
              <Input inputMode="numeric" disabled={!canEdit} value={w[k]} onChange={(e) => setW({ ...w, [k]: e.target.value.replace(/[^\d]/g, "") })} />
              <span className="text-muted">%</span>
            </div>
          </Field>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-3">
        {canEdit ? (
          <Button busy={save.isPending} disabled={sum !== 100} onClick={() => save.mutate()}>Save weights</Button>
        ) : (
          <p className="text-sm text-muted">Only an organization admin can change these.</p>
        )}
        <span className={sum === 100 ? "text-sm text-muted" : "text-sm text-fail"}>Total {sum}%</span>
        {save.isSuccess && <span className="text-sm text-pass">Saved. New AI reviews use these weights.</span>}
      </div>
      <div className="mt-3"><ErrorNote error={save.error} /></div>
    </Section>
  );
}

export default function AiPage() {
  const [days, setDays] = useState("7");
  const usage = useQuery({ queryKey: ["usage", days], queryFn: () => api.get<Usage>(`/ai/usage${qs({ days })}`) });
  const u = usage.data;
  const totals = u?.byAgent.reduce((t, a) => ({ calls: t.calls + a.calls, failures: t.failures + a.failures, tokens: t.tokens + a.promptTokens + a.completionTokens, cost: t.cost + a.costUsd }), { calls: 0, failures: 0, tokens: 0, cost: 0 });

  return (
    <>
      <PageHeader
        title="AI usage & settings"
        description="Every model call is logged with its tokens, cost and latency. Prompts and document text are never logged."
        actions={
          <Select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="1">Last 24 hours</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </Select>
        }
      />
      <div className="grid gap-6">
        <ErrorNote error={usage.error} />
        {!u ? <Loading /> : (
          <>
            <Section title="By agent" description={totals ? `${count(totals.calls)} calls, ${totals.calls ? percent(totals.failures / totals.calls) : "0%"} failed, ${count(totals.tokens)} tokens, about $${totals.cost.toFixed(4)}` : undefined}>
              {u.byAgent.length === 0 ? <p className="text-muted">No AI calls in this period. Run an AI review on a purchase request to see usage here.</p> : (
                <Table>
                  <thead><tr><Th>Agent</Th><Th>Model</Th><Th className="text-right">Calls</Th><Th className="text-right">Failed</Th><Th className="text-right">Tokens in / out</Th><Th className="text-right">Avg. latency</Th><Th className="text-right">Est. cost</Th></tr></thead>
                  <tbody>
                    {u.byAgent.map((a) => (
                      <tr key={a.agent + a.model}>
                        <Td className="font-medium">{humanize(a.agent)}</Td>
                        <Td className="text-muted">{a.model}</Td>
                        <Td className="text-right">{count(a.calls)}</Td>
                        <Td className={a.failures ? "text-right text-fail" : "text-right"}>{count(a.failures)}</Td>
                        <Td className="text-right">{count(a.promptTokens)} / {count(a.completionTokens)}</Td>
                        <Td className="text-right">{duration(a.avgLatencyMs)}</Td>
                        <Td className="text-right">${a.costUsd.toFixed(4)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
              {Object.keys(u.failuresByCode).length > 0 && (
                <p className="mt-4 flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-muted">Failures:</span>
                  {Object.entries(u.failuresByCode).map(([code, n]) => <Badge key={code} tone="fail">{humanize(code)}: {n}</Badge>)}
                </p>
              )}
            </Section>

            <Section title="Recent calls">
              {u.recent.length === 0 ? <p className="text-muted">None yet.</p> : (
                <Table>
                  <thead><tr><Th>When</Th><Th>Agent</Th><Th>Model</Th><Th className="text-right">Tokens</Th><Th className="text-right">Latency</Th><Th>Result</Th></tr></thead>
                  <tbody>
                    {u.recent.map((r, i) => (
                      <tr key={i}>
                        <Td>{dateTime(r.at)}</Td>
                        <Td>{humanize(r.agent)}</Td>
                        <Td className="text-muted">{r.model}</Td>
                        <Td className="text-right">{count(r.tokens)}</Td>
                        <Td className="text-right">{duration(r.latencyMs)}</Td>
                        <Td>{r.success ? <Badge tone="pass">OK</Badge> : <Badge tone="fail">{humanize(r.errorCode ?? "FAILED")}</Badge>}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
            </Section>
          </>
        )}
        <WeightsForm />
      </div>
    </>
  );
}
