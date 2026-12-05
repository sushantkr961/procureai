"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Star } from "lucide-react";
import { api, qs, type Page, type Supplier, type SupplierStats } from "@/lib/api";
import { date, money, percent } from "@/lib/format";
import { useCan } from "@/components/session";
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, PageHeader, Section, Select, Table, Td, Th } from "@/components/ui";

function NewSupplier({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", contactName: "", email: "", phone: "", categories: "", defaultPaymentTerm: "Net 30" });
  const save = useMutation({
    mutationFn: () =>
      api.post("/suppliers", {
        name: f.name,
        contactName: f.contactName || undefined,
        email: f.email || undefined,
        phone: f.phone || undefined,
        defaultPaymentTerm: f.defaultPaymentTerm || undefined,
        categories: f.categories.split(",").map((c) => c.trim()).filter(Boolean),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["suppliers"] });
      onClose();
    },
  });
  return (
    <Section title="New supplier" className="mb-6">
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Company name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Contact person"><Input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Categories" hint="Separate with commas"><Input value={f.categories} onChange={(e) => setF({ ...f, categories: e.target.value })} /></Field>
        <Field label="Default payment terms"><Input value={f.defaultPaymentTerm} onChange={(e) => setF({ ...f, defaultPaymentTerm: e.target.value })} /></Field>
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Button busy={save.isPending} disabled={f.name.trim().length < 2} onClick={() => save.mutate()}>Add supplier</Button>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
      <div className="mt-3"><ErrorNote error={save.error} /></div>
    </Section>
  );
}

function Compare({ ids, onClear }: { ids: string[]; onClear: () => void }) {
  const data = useQuery({
    queryKey: ["suppliers", "compare", ids],
    queryFn: () => api.get<{ suppliers: (Supplier & { stats: SupplierStats })[] }>(`/suppliers/compare${qs({ ids: ids.join(",") })}`),
  });
  const rows: [string, (s: Supplier & { stats: SupplierStats }) => React.ReactNode][] = [
    ["Rating", (s) => `${s.rating.toFixed(1)} / 5`],
    ["On-time delivery", (s) => percent(s.onTimeDeliveryRate)],
    ["Typical delivery", (s) => (s.avgDeliveryDays != null ? `${s.avgDeliveryDays} days` : "—")],
    ["Payment terms", (s) => s.defaultPaymentTerm ?? "—"],
    ["Quotations received", (s) => s.stats.quotationCount],
    ["Average quotation", (s) => money(s.stats.averageQuotationTotal)],
    ["Purchase orders", (s) => s.stats.purchaseOrderCount],
    ["Last quotation", (s) => date(s.stats.lastQuotationAt)],
  ];
  return (
    <Section title="Side-by-side comparison" className="mb-6" actions={<Button variant="ghost" onClick={onClear}>Clear selection</Button>}>
      {data.isLoading ? <Loading /> : data.error ? <ErrorNote error={data.error} /> : (
        <Table>
          <thead><tr><Th />{data.data!.suppliers.map((s) => <Th key={s.id} className="text-ink">{s.name}</Th>)}</tr></thead>
          <tbody>
            {rows.map(([label, cell]) => (
              <tr key={label}><Td className="text-muted">{label}</Td>{data.data!.suppliers.map((s) => <Td key={s.id}>{cell(s)}</Td>)}</tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}

export default function SuppliersPage() {
  const canManage = useCan("supplier:manage");
  const [q, setQ] = useState("");
  const [minRating, setMinRating] = useState("");
  const [sort, setSort] = useState("name");
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);

  const list = useQuery({
    queryKey: ["suppliers", q, minRating, sort],
    queryFn: () => api.get<Page<Supplier>>(`/suppliers${qs({ q, minRating, sort, order: sort === "name" ? "asc" : "desc", pageSize: 100 })}`),
    placeholderData: (p) => p,
  });

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= 5 ? s : [...s, id]));

  return (
    <>
      <PageHeader
        title="Suppliers"
        description="Supplier profiles, performance and quotation history."
        actions={
          <>
            {selected.length >= 2 && <Button variant="secondary" onClick={() => setComparing(true)}>Compare {selected.length} suppliers</Button>}
            {canManage && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden /> Add supplier</Button>}
          </>
        }
      />
      {adding && <NewSupplier onClose={() => setAdding(false)} />}
      {comparing && selected.length >= 2 && <Compare ids={selected} onClear={() => { setSelected([]); setComparing(false); }} />}

      <div className="mb-4 flex flex-wrap gap-3">
        <Input aria-label="Search suppliers" placeholder="Search by name or contact" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Minimum rating" className="max-w-[180px]" value={minRating} onChange={(e) => setMinRating(e.target.value)}>
          <option value="">Any rating</option>
          <option value="4">4.0 and above</option>
          <option value="3.5">3.5 and above</option>
        </Select>
        <Select aria-label="Sort by" className="max-w-[200px]" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="name">Sort by name</option>
          <option value="rating">Highest rated</option>
          <option value="onTimeDeliveryRate">Most on time</option>
        </Select>
      </div>

      {list.isLoading ? <Loading /> : !list.data?.items.length ? (
        <Empty title="No suppliers match">Try a different search or lower the rating filter.</Empty>
      ) : (
        <div className="rounded-lg border border-line bg-sheet">
          <Table>
            <thead>
              <tr><Th className="w-10"><span className="sr-only">Select to compare</span></Th><Th>Supplier</Th><Th>Categories</Th><Th>Rating</Th><Th>On time</Th><Th>Payment terms</Th></tr>
            </thead>
            <tbody>
              {list.data.items.map((s) => (
                <tr key={s.id} className="hover:bg-paper">
                  <Td>
                    <input type="checkbox" aria-label={`Compare ${s.name}`} checked={selected.includes(s.id)} onChange={() => toggle(s.id)} className="accent-[var(--color-carbon)]" />
                  </Td>
                  <Td>
                    <Link href={`/suppliers/${s.id}`} className="font-medium hover:text-carbon hover:underline">{s.name}</Link>
                    <div className="text-xs text-muted">{s.contactName}{!s.isActive && " (inactive)"}</div>
                  </Td>
                  <Td><div className="flex flex-wrap gap-1">{s.categories.map((c) => <Badge key={c}>{c}</Badge>)}</div></Td>
                  <Td><span className="inline-flex items-center gap-1"><Star className="h-3.5 w-3.5 text-warn" aria-hidden />{s.rating.toFixed(1)}</span></Td>
                  <Td className={s.onTimeDeliveryRate < 0.8 ? "text-fail" : ""}>{percent(s.onTimeDeliveryRate)}</Td>
                  <Td>{s.defaultPaymentTerm ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="px-3 py-2 text-sm text-muted">Select 2 to 5 suppliers to compare them side by side.</p>
        </div>
      )}
    </>
  );
}
