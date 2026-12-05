"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { PR_STATUSES } from "@procureai/shared";
import { api, qs, type Page, type PurchaseRequestSummary } from "@/lib/api";
import { date, humanize, money } from "@/lib/format";
import { useCan, useUser } from "@/components/session";
import { Button, Empty, ErrorNote, Input, Loading, PageHeader, Select, StatusBadge, Table, Td, Th } from "@/components/ui";

export default function RequestsPage() {
  const user = useUser();
  const canCreate = useCan("pr:create");
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: ["requests", status, q, page],
    queryFn: () => api.get<Page<PurchaseRequestSummary>>(`/purchase-requests${qs({ status, q, page, pageSize: 20 })}`),
    placeholderData: (prev) => prev,
  });
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  return (
    <>
      <PageHeader
        title="Purchase requests"
        description={user.role === "EMPLOYEE" ? "Requests you have raised." : "All requests in your organization."}
        actions={canCreate && (
          <Link href="/requests/new"><Button><Plus className="h-4 w-4" aria-hidden /> New request</Button></Link>
        )}
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <Input aria-label="Search by title or number" placeholder="Search by title or number" className="max-w-xs" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <Select aria-label="Status" className="max-w-[200px]" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          {PR_STATUSES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
        </Select>
      </div>

      <ErrorNote error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty title={q || status ? "No requests match these filters" : "No purchase requests yet"}>
          {canCreate && !q && !status && "Raise a request for the materials, equipment or services you need."}
        </Empty>
      ) : (
        <div className="rounded-lg border border-line bg-sheet">
          <Table>
            <thead>
              <tr><Th>Request</Th><Th>Department</Th><Th>Requester</Th><Th className="text-right">Budget</Th><Th>Raised</Th><Th>Status</Th></tr>
            </thead>
            <tbody>
              {list.data.items.map((r) => (
                <tr key={r.id} className="hover:bg-paper">
                  <Td>
                    <Link href={`/requests/${r.id}`} className="font-medium hover:text-carbon hover:underline">{r.title}</Link>
                    <div className="text-xs text-muted">{r.number}, {r.itemCount} item{r.itemCount === 1 ? "" : "s"}</div>
                  </Td>
                  <Td>{r.department}</Td>
                  <Td>{r.requester.name}</Td>
                  <Td className="text-right">{money(r.estimatedBudget)}</Td>
                  <Td>{date(r.createdAt)}</Td>
                  <Td><StatusBadge status={r.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <div className="flex items-center justify-between px-3 py-2 text-sm text-muted">
            <span>{list.data.total} requests</span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span>Page {page} of {pages}</span>
              <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
