"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, qs, type Page } from "@/lib/api";
import { date, money } from "@/lib/format";
import { Empty, Loading, PageHeader, Select, StatusBadge, Table, Td, Th } from "@/components/ui";

type Order = {
  id: string;
  number: string;
  status: string;
  total: number;
  supplier: { id: string; name: string };
  purchaseRequest: { id: string; number: string; title: string };
  createdAt: string;
};

export default function OrdersPage() {
  const [status, setStatus] = useState("");
  const list = useQuery({ queryKey: ["orders", status], queryFn: () => api.get<Page<Order>>(`/purchase-orders${qs({ status, pageSize: 100 })}`) });

  return (
    <>
      <PageHeader title="Purchase orders" description="Created only after an approver approves and procurement confirms." />
      <Select aria-label="Status" className="mb-4 max-w-[200px]" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option>
        <option value="ISSUED">Issued</option>
        <option value="DRAFT">Draft</option>
        <option value="CANCELLED">Cancelled</option>
      </Select>
      {list.isLoading ? <Loading /> : !list.data?.items.length ? <Empty title="No purchase orders yet" /> : (
        <div className="rounded-lg border border-line bg-sheet">
          <Table>
            <thead><tr><Th>Order</Th><Th>Supplier</Th><Th>For request</Th><Th className="text-right">Total</Th><Th>Created</Th><Th>Status</Th></tr></thead>
            <tbody>
              {list.data.items.map((o) => (
                <tr key={o.id} className="hover:bg-paper">
                  <Td><Link href={`/orders/${o.id}`} className="font-medium hover:text-carbon hover:underline">{o.number}</Link></Td>
                  <Td>{o.supplier.name}</Td>
                  <Td><Link href={`/requests/${o.purchaseRequest.id}`} className="hover:underline">{o.purchaseRequest.title}</Link><div className="text-xs text-muted">{o.purchaseRequest.number}</div></Td>
                  <Td className="text-right">{money(o.total)}</Td>
                  <Td>{date(o.createdAt)}</Td>
                  <Td><StatusBadge status={o.status} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </>
  );
}
