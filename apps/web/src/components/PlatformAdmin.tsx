"use client";

import { useQuery } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { Button, ErrorNote, Loading, PageHeader, Section, Table, Td, Th } from "./ui";

type Org = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  users: number;
  activeUsers: number;
  suppliers: number;
  purchaseRequests: number;
  purchaseOrders: number;
  aiCalls30d: number;
  aiFailures30d: number;
};

/**
 * The Super Admin's view. The platform admin belongs to no organization, so it
 * sees counts for each tenant but never a request, quotation or document.
 */
export function PlatformAdmin({ name, onSignOut }: { name: string; onSignOut: () => void }) {
  const orgs = useQuery({ queryKey: ["platform", "organizations"], queryFn: () => api.get<{ organizations: Org[] }>("/platform/organizations") });
  const n = (v: number) => v.toLocaleString("en-IN");

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-10">
      <PageHeader
        title="Organizations"
        description={`Signed in as ${name}, platform admin. You see how each organization uses ProcureAI, not its purchase data.`}
        actions={<Button variant="secondary" onClick={onSignOut}><LogOut className="h-4 w-4" aria-hidden /> Sign out</Button>}
      />
      <Section title="Tenants" description="AI figures cover the last 30 days.">
        <ErrorNote error={orgs.error} />
        {orgs.isLoading ? <Loading /> : (
          <Table>
            <thead>
              <tr>
                <Th>Organization</Th>
                <Th className="text-right">Users (active)</Th>
                <Th className="text-right">Suppliers</Th>
                <Th className="text-right">Requests</Th>
                <Th className="text-right">Purchase orders</Th>
                <Th className="text-right">AI calls</Th>
                <Th className="text-right">AI failures</Th>
                <Th>Since</Th>
              </tr>
            </thead>
            <tbody>
              {orgs.data?.organizations.map((o) => (
                <tr key={o.id}>
                  <Td><span className="font-medium">{o.name}</span><div className="text-xs text-muted">{o.slug}</div></Td>
                  <Td className="text-right">{n(o.users)} ({n(o.activeUsers)})</Td>
                  <Td className="text-right">{n(o.suppliers)}</Td>
                  <Td className="text-right">{n(o.purchaseRequests)}</Td>
                  <Td className="text-right">{n(o.purchaseOrders)}</Td>
                  <Td className="text-right">{n(o.aiCalls30d)}</Td>
                  <Td className={o.aiFailures30d ? "text-right text-fail" : "text-right"}>{n(o.aiFailures30d)}</Td>
                  <Td>{date(o.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Section>
    </div>
  );
}
