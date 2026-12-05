"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { PRIORITIES, PurchaseRequestInputSchema } from "@procureai/shared";
import { api, type PurchaseRequestDetail } from "@/lib/api";
import { humanize, money } from "@/lib/format";
import { useUser } from "@/components/session";
import { Button, ErrorNote, Field, Input, PageHeader, Section, Select, Textarea } from "@/components/ui";

type Item = { name: string; quantity: string; unit: string; estimatedUnitPrice: string };
const blank: Item = { name: "", quantity: "", unit: "pcs", estimatedUnitPrice: "" };

export default function NewRequestPage() {
  const router = useRouter();
  const user = useUser();
  const [form, setForm] = useState({ title: "", department: "", priority: "MEDIUM", estimatedBudget: "", expectedDeliveryDate: "", justification: "" });
  const [items, setItems] = useState<Item[]>([{ ...blank }]);
  const [problems, setProblems] = useState<string[]>([]);

  const estimate = items.reduce((s, i) => s + (Number(i.quantity) || 0) * (Number(i.estimatedUnitPrice) || 0), 0);

  const create = useMutation({
    mutationFn: async (submit: boolean) => {
      const body = {
        ...form,
        estimatedBudget: form.estimatedBudget,
        expectedDeliveryDate: form.expectedDeliveryDate || undefined,
        justification: form.justification || undefined,
        items: items.map((i) => ({ ...i, estimatedUnitPrice: i.estimatedUnitPrice || undefined })),
      };
      // Same schema as the API, so mistakes show before sending.
      const parsed = PurchaseRequestInputSchema.safeParse(body);
      if (!parsed.success) {
        setProblems(parsed.error.issues.map((i) => `${i.path.join(" ") || "Form"}: ${i.message}`));
        throw new Error("Please fix the highlighted fields.");
      }
      setProblems([]);
      const pr = await api.post<PurchaseRequestDetail>("/purchase-requests", parsed.data);
      if (submit) await api.post(`/purchase-requests/${pr.id}/transitions`, { action: "submit" });
      return pr;
    },
    onSuccess: (pr) => router.push(`/requests/${pr.id}`),
  });

  const setItem = (i: number, patch: Partial<Item>) => setItems(items.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(true);
  };

  return (
    <>
      <PageHeader title="New purchase request" description="Describe what you need. Procurement collects supplier quotations once you submit." />
      <form onSubmit={onSubmit} className="grid gap-6">
        <Section title="Request">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Title"><Input required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Bearings for line 2 shutdown" /></Field>
            <Field label="Department"><Input required value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} placeholder={user.role === "EMPLOYEE" ? "e.g. Maintenance" : ""} /></Field>
            <Field label="Priority">
              <Select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{humanize(p)}</option>)}
              </Select>
            </Field>
            <Field label="Needed by"><Input type="date" value={form.expectedDeliveryDate} onChange={(e) => setForm({ ...form, expectedDeliveryDate: e.target.value })} /></Field>
            <Field label="Budget (INR, including tax)" hint={estimate > 0 ? `Items add up to ${money(estimate)} before tax.` : undefined}>
              <Input required inputMode="decimal" value={form.estimatedBudget} onChange={(e) => setForm({ ...form, estimatedBudget: e.target.value })} />
            </Field>
            <Field label="Justification"><Textarea rows={3} value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} /></Field>
          </div>
        </Section>

        <Section title="Items" actions={<Button type="button" variant="ghost" onClick={() => setItems([...items, { ...blank }])}><Plus className="h-4 w-4" aria-hidden /> Add item</Button>}>
          <div className="space-y-3">
            {items.map((it, i) => (
              <div key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_110px_100px_150px_auto]">
                <Field label={i === 0 ? "Item" : ""}><Input aria-label={`Item ${i + 1} name`} required value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} /></Field>
                <Field label={i === 0 ? "Quantity" : ""}><Input aria-label={`Item ${i + 1} quantity`} required inputMode="decimal" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} /></Field>
                <Field label={i === 0 ? "Unit" : ""}><Input aria-label={`Item ${i + 1} unit`} value={it.unit} onChange={(e) => setItem(i, { unit: e.target.value })} /></Field>
                <Field label={i === 0 ? "Est. unit price" : ""}><Input aria-label={`Item ${i + 1} estimated unit price`} inputMode="decimal" value={it.estimatedUnitPrice} onChange={(e) => setItem(i, { estimatedUnitPrice: e.target.value })} /></Field>
                <Button type="button" variant="ghost" aria-label={`Remove item ${i + 1}`} disabled={items.length === 1} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        </Section>

        {problems.length > 0 && (
          <ul role="alert" className="list-inside list-disc rounded-md border border-fail/25 bg-fail-soft px-4 py-3 text-sm text-fail">
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
        {!problems.length && <ErrorNote error={create.error} />}
        <div className="flex gap-2">
          <Button type="submit" busy={create.isPending && create.variables === true}>Submit request</Button>
          <Button type="button" variant="secondary" busy={create.isPending && create.variables === false} onClick={() => create.mutate(false)}>Save as draft</Button>
        </div>
      </form>
    </>
  );
}
