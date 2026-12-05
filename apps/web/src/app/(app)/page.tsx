"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api, qs, type Dashboard, type Page, type PurchaseRequestSummary } from "@/lib/api";
import { count, date, duration, money } from "@/lib/format";
import { useUser } from "@/components/session";
import { ErrorNote, Loading, PageHeader, Section, StatusBadge, Table, Td, Th } from "@/components/ui";

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="px-5 py-4">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tracking-tight">{value}</dd>
      {note && <dd className="text-xs text-muted">{note}</dd>}
    </div>
  );
}

export default function OverviewPage() {
  const user = useUser();
  const dash = useQuery({ queryKey: ["dashboard"], queryFn: () => api.get<Dashboard>("/dashboard") });
  const waiting = useQuery({
    queryKey: ["requests", "awaiting"],
    queryFn: () => api.get<Page<PurchaseRequestSummary>>(`/purchase-requests${qs({ status: "AWAITING_APPROVAL", pageSize: 5 })}`),
  });
  const review = useQuery({
    queryKey: ["requests", "in-review"],
    queryFn: () => api.get<Page<PurchaseRequestSummary>>(`/purchase-requests${qs({ status: "IN_REVIEW", pageSize: 5 })}`),
  });

  if (dash.isLoading) return <Loading />;
  if (dash.error) return <ErrorNote error={dash.error} />;
  const d = dash.data!;
  const queue = user.role === "APPROVER" ? waiting.data : review.data;

  return (
    <>
      <PageHeader
        title={`Good to see you, ${user.name.split(" ")[0]}`}
        description={
          d.pendingApprovals > 0
            ? `${d.pendingApprovals} purchase ${d.pendingApprovals === 1 ? "request is" : "requests are"} waiting for an approval decision.`
            : "Nothing is waiting for approval."
        }
      />

      <div className="grid gap-6">
        <section aria-label="Procurement figures" className="rounded-lg border border-line bg-sheet">
          <dl className="grid divide-line sm:grid-cols-2 sm:divide-x lg:grid-cols-4 [&>div]:border-b [&>div]:border-line lg:[&>div]:border-b-0">
            <Figure label="Purchase requests" value={count(d.totalPurchaseRequests)} note={`${d.purchaseRequestsByStatus.IN_REVIEW ?? 0} in review`} />
            <Figure label="Waiting for approval" value={count(d.pendingApprovals)} />
            <Figure label="Purchase orders issued" value={count(d.approvedPurchaseOrders)} note={`${count(d.activeSuppliers)} active suppliers`} />
            <Figure label="Ordered value" value={money(d.totalProcurementExpenses)} note={`${money(d.estimatedSavings)} below the highest quotes`} />
          </dl>
          <dl className="grid border-t border-line bg-paper/60 text-sm sm:grid-cols-4 sm:divide-x sm:divide-line">
            <div className="px-5 py-3"><dt className="text-muted">AI requests</dt><dd className="font-medium">{count(d.aiRequests)}</dd></div>
            <div className="px-5 py-3"><dt className="text-muted">Tokens used</dt><dd className="font-medium">{count(d.tokenConsumption.total)}</dd></div>
            <div className="px-5 py-3"><dt className="text-muted">Estimated AI cost</dt><dd className="font-medium">${d.estimatedAiCostUsd.toFixed(4)}</dd></div>
            <div className="px-5 py-3"><dt className="text-muted">Avg. automated processing</dt><dd className="font-medium">{duration(d.averageProcessingMs)}</dd></div>
          </dl>
        </section>

        <Section
          title={user.role === "APPROVER" ? "Waiting for your decision" : "In review"}
          description={user.role === "APPROVER" ? "The AI has compared quotations and checked policy for these." : "Ready for quotation upload and AI comparison."}
          actions={<Link href="/requests" className="text-sm font-medium text-carbon hover:underline">All requests</Link>}
        >
          {!queue ? (
            <Loading />
          ) : queue.items.length === 0 ? (
            <p className="text-muted">Nothing here right now.</p>
          ) : (
            <Table>
              <thead>
                <tr><Th>Request</Th><Th>Department</Th><Th className="text-right">Budget</Th><Th>Raised</Th><Th>Status</Th></tr>
              </thead>
              <tbody>
                {queue.items.map((r) => (
                  <tr key={r.id} className="hover:bg-paper">
                    <Td>
                      <Link href={`/requests/${r.id}`} className="font-medium text-ink hover:text-carbon hover:underline">{r.title}</Link>
                      <div className="text-xs text-muted">{r.number}</div>
                    </Td>
                    <Td>{r.department}</Td>
                    <Td className="text-right">{money(r.estimatedBudget)}</Td>
                    <Td>{date(r.createdAt)}</Td>
                    <Td><StatusBadge status={r.status} /></Td>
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
