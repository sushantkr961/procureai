"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@/lib/api";
import { date, humanize, money } from "@/lib/format";
import { ErrorNote, Loading, PageHeader, Section, StatusBadge } from "@/components/ui";

type Snapshot = {
  supplier?: { name?: string } | string;
  total?: number;
  deliveryDays?: number | null;
  paymentTerms?: string | null;
  approvalComment?: string | null;
  approvals?: { approver: string; decision: string; at: string }[];
  policyReferences?: string[];
  confirmedAt?: string;
};

type Order = {
  id: string;
  number: string;
  status: string;
  total: number;
  supplier: { id: string; name: string };
  purchaseRequest: { id: string; number: string; title: string; department: string };
  snapshot: Snapshot;
  createdAt: string;
};

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const o = useQuery({ queryKey: ["order", id], queryFn: () => api.get<Order>(`/purchase-orders/${id}`) });
  if (o.isLoading) return <Loading />;
  if (o.error) return <ErrorNote error={o.error} />;
  const d = o.data!;
  const s = d.snapshot ?? {};

  return (
    <>
      <Link href="/orders" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" aria-hidden /> Purchase orders</Link>
      <PageHeader title={d.number} description={<span className="flex items-center gap-2"><StatusBadge status={d.status} /> created {date(d.createdAt)}</span>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Order">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div><dt className="text-muted">Supplier</dt><dd className="font-medium"><Link href={`/suppliers/${d.supplier.id}`} className="hover:underline">{d.supplier.name}</Link></dd></div>
            <div><dt className="text-muted">Total</dt><dd className="text-lg font-semibold">{money(d.total)}</dd></div>
            <div><dt className="text-muted">For request</dt><dd><Link href={`/requests/${d.purchaseRequest.id}`} className="font-medium hover:underline">{d.purchaseRequest.title}</Link><div className="text-muted">{d.purchaseRequest.number}, {d.purchaseRequest.department}</div></dd></div>
            <div><dt className="text-muted">Delivery and payment</dt><dd>{s.deliveryDays != null ? `${s.deliveryDays} days` : "—"}, {s.paymentTerms ?? "—"}</dd></div>
          </dl>
        </Section>
        <Section title="Approval record" description="Frozen when the order was created; later changes to the request or quotation do not alter it.">
          <dl className="space-y-3 text-sm">
            {s.approvals?.map((a, i) => <div key={i}><dt className="text-muted">{humanize(a.decision)}</dt><dd>{a.approver}, {date(a.at)}</dd></div>)}
            {s.approvalComment && <div><dt className="text-muted">Approver comment</dt><dd>“{s.approvalComment}”</dd></div>}
            {s.confirmedAt && <div><dt className="text-muted">Confirmed</dt><dd>{date(s.confirmedAt)}</dd></div>}
            {!!s.policyReferences?.length && <div><dt className="text-muted">Policy references</dt><dd><ul className="list-inside list-disc">{s.policyReferences.map((p) => <li key={p}>{p}</li>)}</ul></dd></div>}
          </dl>
        </Section>
      </div>
    </>
  );
}
