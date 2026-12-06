"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api, type Supplier, type SupplierStats } from "@/lib/api";
import { date, money, percent } from "@/lib/format";
import { Badge, ErrorNote, Loading, PageHeader, Section, Table, Td, Th } from "@/components/ui";

type Detail = Supplier & {
  stats: SupplierStats;
  recentQuotations: { id: string; purchaseRequestId: string; total: number | null; deliveryDays: number | null; paymentTerms: string | null; createdAt: string }[];
};

export default function SupplierPage() {
  const { id } = useParams<{ id: string }>();
  const s = useQuery({ queryKey: ["supplier", id], queryFn: () => api.get<Detail>(`/suppliers/${id}`) });
  if (s.isLoading) return <Loading />;
  if (s.error) return <ErrorNote error={s.error} />;
  const d = s.data!;

  return (
    <>
      <Link href="/suppliers" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" aria-hidden /> Suppliers</Link>
      <PageHeader title={d.name} description={<span className="flex flex-wrap gap-1">{d.categories.map((c) => <Badge key={c}>{c}</Badge>)}</span>} />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <dl className="grid content-start gap-4 rounded-lg border border-line bg-sheet p-5 text-sm">
          <div><dt className="text-muted">Contact</dt><dd className="font-medium">{d.contactName ?? "—"}</dd><dd>{d.email}</dd><dd>{d.phone}</dd></div>
          <div><dt className="text-muted">Address</dt><dd>{d.address ?? "—"}</dd></div>
          <div><dt className="text-muted">Rating</dt><dd className="text-lg font-semibold">{d.rating.toFixed(1)} / 5</dd></div>
          <div><dt className="text-muted">On-time delivery</dt><dd className="text-lg font-semibold">{percent(d.onTimeDeliveryRate)}</dd></div>
          <div><dt className="text-muted">Typical delivery</dt><dd className="font-medium">{d.avgDeliveryDays != null ? `${d.avgDeliveryDays} days` : "—"}</dd></div>
          <div><dt className="text-muted">Payment terms</dt><dd className="font-medium">{d.defaultPaymentTerm ?? "—"}</dd></div>
          <div><dt className="text-muted">Products</dt><dd>{d.products.join(", ") || "—"}</dd></div>
        </dl>
        <Section title="Quotation history" description={`${d.stats.quotationCount} ${d.stats.quotationCount === 1 ? "quotation" : "quotations"}, ${d.stats.purchaseOrderCount} ${d.stats.purchaseOrderCount === 1 ? "purchase order" : "purchase orders"}, average ${money(d.stats.averageQuotationTotal)}.`}>
          {d.recentQuotations.length === 0 ? <p className="text-muted">No quotations from this supplier yet.</p> : (
            <Table>
              <thead><tr><Th>Received</Th><Th className="text-right">Total</Th><Th>Delivery</Th><Th>Payment</Th><Th /></tr></thead>
              <tbody>
                {d.recentQuotations.map((q) => (
                  <tr key={q.id}>
                    <Td>{date(q.createdAt)}</Td>
                    <Td className="text-right">{money(q.total)}</Td>
                    <Td>{q.deliveryDays != null ? `${q.deliveryDays} days` : "—"}</Td>
                    <Td>{q.paymentTerms ?? "—"}</Td>
                    <Td className="text-right"><Link className="text-sm text-carbon hover:underline" href={`/requests/${q.purchaseRequestId}`}>View request</Link></Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Section>
      </div>
    </>
  );
}
