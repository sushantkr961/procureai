/**
 * Demo data seeder. All data is fake.
 *
 * Creates: 3 organizations, 20 users, 30 suppliers, 50 purchase requests
 * across every status, 50+ quotations, 10 policy documents, 5 supplier
 * quotation documents (one containing a prompt-injection attempt) and
 * 20 purchase orders.
 *
 * Re-running resets the business data and keeps the same users, so the
 * result is the same every time (fixed random seed).
 *
 * Policy chunks and embeddings are created by the RAG indexer, not here.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma, PrismaClient, type PurchaseRequestStatus, type Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { CATALOG, DEMO_REQUESTS, type ItemSeed, type SupplierSeed } from "./seed-data/catalog";
import { computeTotals } from "../src/modules/quotations/pricing";

const prisma = new PrismaClient();
const here = dirname(fileURLToPath(import.meta.url));
export const DEMO_PASSWORD = "Demo@1234";
const YEAR = 2026;
const TODAY = new Date("2026-12-05T10:00:00+05:30");

// ---------- deterministic randomness ----------
let state = 20261205;
function rand(): number {
  // mulberry32
  state |= 0;
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
const between = (min: number, max: number) => Math.round(min + rand() * (max - min));
const daysAgo = (n: number) => new Date(TODAY.getTime() - n * 86_400_000);
const daysAhead = (from: Date, n: number) => new Date(from.getTime() + n * 86_400_000);
const dec = (n: number) => new Prisma.Decimal(n.toFixed(2));

// ---------- organizations and users ----------
const ORGS = [
  { slug: "acme-steel", name: "Acme Steel Works", departments: ["Production", "Maintenance", "IT"] },
  { slug: "nimbus-motors", name: "Nimbus Motors", departments: ["Assembly", "Quality", "Admin"] },
  { slug: "orchid-pharma", name: "Orchid Pharma Labs", departments: ["R&D", "Packaging", "Facilities"] },
] as const;

// Per organization: 1 org admin, 1 procurement manager, 2 approvers, 2 employees = 6.
// 3 organizations x 6 + 2 super admins = 20 users.
const ORG_TEAM: { key: string; name: string; role: Role }[] = [
  { key: "admin", name: "Aarav Mehta", role: "ORG_ADMIN" },
  { key: "procurement", name: "Priya Nair", role: "PROCUREMENT_MANAGER" },
  { key: "approver", name: "Rohan Gupta", role: "APPROVER" },
  { key: "approver2", name: "Kavya Iyer", role: "APPROVER" },
  { key: "employee", name: "Vikram Singh", role: "EMPLOYEE" },
  { key: "employee2", name: "Neha Joshi", role: "EMPLOYEE" },
];

// How many requests of each status per organization (totals: 50).
const STATUS_PLAN: Record<string, Partial<Record<PurchaseRequestStatus, number>>> = {
  "acme-steel": { DRAFT: 2, SUBMITTED: 2, IN_REVIEW: 1, AWAITING_APPROVAL: 2, APPROVED: 1, REJECTED: 2, ORDERED: 7 },
  "nimbus-motors": { DRAFT: 2, SUBMITTED: 2, IN_REVIEW: 1, AWAITING_APPROVAL: 2, APPROVED: 1, REJECTED: 2, ORDERED: 7 },
  "orchid-pharma": { DRAFT: 1, SUBMITTED: 2, IN_REVIEW: 2, AWAITING_APPROVAL: 1, APPROVED: 1, REJECTED: 1, ORDERED: 6 },
};
// Plus one demo request IN_REVIEW for acme-steel and nimbus-motors (see DEMO_REQUESTS).

const PO_STATUSES = ["ISSUED", "ISSUED", "ISSUED", "DRAFT", "ISSUED", "CANCELLED", "ISSUED"] as const;
const REJECT_REASONS = [
  "Budget not available this quarter; resubmit in January.",
  "Only one quotation attached; policy requires at least two.",
  "Duplicate of an order already placed last month.",
  "Specification unclear; please confirm grade with Quality.",
  "Preferred supplier rating is below the policy minimum.",
];

async function resetBusinessData() {
  // Children first. Users and organizations are kept (upserted below).
  await prisma.auditLog.deleteMany();
  await prisma.aiUsageLog.deleteMany();
  await prisma.pendingAction.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.approval.deleteMany();
  await prisma.workflowStage.deleteMany();
  await prisma.workflowRun.deleteMany();
  await prisma.quotationItem.deleteMany();
  await prisma.quotation.deleteMany();
  await prisma.documentChunk.deleteMany();
  await prisma.document.deleteMany();
  await prisma.purchaseRequestItem.deleteMany();
  await prisma.purchaseRequest.deleteMany();
  await prisma.supplier.deleteMany();
}

async function seedPeople(passwordHash: string) {
  for (const email of ["superadmin@procureai.test", "platform@procureai.test"]) {
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name: "Platform Admin", role: "SUPER_ADMIN", passwordHash },
    });
  }
  const result: Record<string, { orgId: string; users: Record<string, { id: string; name: string }> }> = {};
  for (const org of ORGS) {
    const organization = await prisma.organization.upsert({
      where: { slug: org.slug },
      update: {},
      create: { slug: org.slug, name: org.name },
    });
    const users: Record<string, { id: string; name: string }> = {};
    for (const [i, member] of ORG_TEAM.entries()) {
      const email = `${member.key}@${org.slug}.test`;
      const user = await prisma.user.upsert({
        where: { email },
        update: {},
        create: {
          email,
          name: member.name,
          role: member.role,
          passwordHash,
          organizationId: organization.id,
          department: org.departments[i % org.departments.length],
        },
      });
      users[member.key] = { id: user.id, name: user.name };
    }
    result[org.slug] = { orgId: organization.id, users };
  }
  return result;
}

async function seedSuppliers(orgId: string, suppliers: SupplierSeed[]) {
  const map = new Map<string, { id: string; seed: SupplierSeed }>();
  for (const s of suppliers) {
    const slug = s.name.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 18);
    const row = await prisma.supplier.create({
      data: {
        organizationId: orgId,
        name: s.name,
        contactName: s.contactName,
        email: `sales@${slug}.example`,
        phone: `+91 ${between(70000, 99999)} ${between(10000, 99999)}`,
        address: `${s.city}, India (sample address)`,
        categories: s.categories,
        products: s.products,
        defaultPaymentTerm: s.paymentTerm,
        rating: s.rating,
        onTimeDeliveryRate: s.onTime,
        avgDeliveryDays: s.deliveryDays,
      },
    });
    map.set(s.name, { id: row.id, seed: s });
  }
  return map;
}

async function seedPolicies(orgId: string, slug: string, uploadedById: string) {
  const dir = join(here, "seed-data", "policies", slug);
  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    const title = text.split("\n")[0]!.replace(/^#\s*/, "").split(" — ").pop()!;
    await prisma.document.create({
      data: {
        organizationId: orgId,
        kind: "POLICY",
        status: "EXTRACTED",
        title,
        fileName: file,
        mimeType: "text/markdown",
        sizeBytes: Buffer.byteLength(text),
        storageKey: `seed/policies/${slug}/${file}`,
        textContent: text,
        uploadedById,
      },
    });
  }
  return files.length;
}

/** Historical contracts for the knowledge base (not attached to a request). */
async function seedContracts(orgId: string, slug: string, uploadedById: string) {
  const dir = join(here, "seed-data", "contracts", slug);
  if (!existsSync(dir)) return 0;
  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    const title = text.split("\n")[0]!.replace(/^#\s*/, "").split(" — ").pop()!;
    await prisma.document.create({
      data: {
        organizationId: orgId,
        kind: "CONTRACT",
        status: "EXTRACTED",
        title,
        fileName: file,
        mimeType: "text/markdown",
        sizeBytes: Buffer.byteLength(text),
        storageKey: `seed/contracts/${slug}/${file}`,
        textContent: text,
        uploadedById,
      },
    });
  }
  return files.length;
}

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  await resetBusinessData();
  const people = await seedPeople(passwordHash);

  const counts = { suppliers: 0, requests: 0, quotations: 0, orders: 0, policies: 0, contracts: 0, documents: 0 };

  for (const org of ORGS) {
    const { orgId, users } = people[org.slug]!;
    const catalog = CATALOG[org.slug]!;
    const suppliers = await seedSuppliers(orgId, catalog.suppliers);
    counts.suppliers += suppliers.size;
    counts.policies += await seedPolicies(orgId, org.slug, users.admin!.id);
    counts.contracts += await seedContracts(orgId, org.slug, users.admin!.id);

    // Build the list of requests to create, oldest first, so numbers follow dates.
    const plan: { status: PurchaseRequestStatus; demo?: (typeof DEMO_REQUESTS)[number] }[] = [];
    for (const [status, n] of Object.entries(STATUS_PLAN[org.slug]!)) {
      for (let i = 0; i < n!; i++) plan.push({ status: status as PurchaseRequestStatus });
    }
    // Shuffle deterministically, then put finished work (ORDERED) earlier in time.
    plan.sort(() => rand() - 0.5);
    plan.sort((a, b) => (a.status === "ORDERED" ? 0 : 1) - (b.status === "ORDERED" ? 0 : 1));
    for (const demo of DEMO_REQUESTS.filter((d) => d.org === org.slug)) plan.push({ status: "IN_REVIEW", demo });

    let prSeq = 0;
    let poSeq = 0;
    for (const [index, entry] of plan.entries()) {
      const createdAt = daysAgo(Math.max(1, 90 - Math.round((index / plan.length) * 88)));
      const requesterKey = pick(["employee", "employee2", "employee", "procurement"] as const);
      const requester = users[requesterKey]!;
      const number = `PR-${YEAR}-${String(++prSeq).padStart(4, "0")}`;

      // ----- items -----
      let title: string;
      let department: string;
      let lines: { item: ItemSeed; quantity: number; estimatedUnitPrice: number }[];
      if (entry.demo) {
        title = entry.demo.title;
        department = entry.demo.department;
        lines = entry.demo.items.map((i) => ({
          item: { name: i.name, category: "", unit: i.unit, unitPrice: i.price },
          quantity: i.quantity,
          estimatedUnitPrice: i.price,
        }));
      } else {
        const t = pick(catalog.titles);
        title = t.title;
        department = t.department;
        const pool = catalog.items.filter((i) => i.category === t.category);
        const chosen = pool.slice(0, between(1, Math.min(3, pool.length)));
        lines = chosen.map((item) => ({
          item,
          quantity: item.unitPrice > 20000 ? between(1, 4) : item.unitPrice > 2000 ? between(4, 20) : between(20, 200),
          estimatedUnitPrice: Math.round(item.unitPrice * (1 + rand() * 0.1)),
        }));
      }
      const budget = entry.demo
        ? entry.demo.budget
        : Math.ceil((lines.reduce((s, l) => s + l.quantity * l.estimatedUnitPrice, 0) * 1.18) / 1000) * 1000;

      const pr = await prisma.purchaseRequest.create({
        data: {
          organizationId: orgId,
          number,
          title,
          department,
          priority: entry.demo?.priority ?? pick(["LOW", "MEDIUM", "MEDIUM", "HIGH", "URGENT"] as const),
          status: entry.status,
          estimatedBudget: dec(budget),
          expectedDeliveryDate: daysAhead(createdAt, between(14, 45)),
          justification: entry.demo
            ? "Line 2 vibration readings are above limit; bearings to be replaced in the next planned shutdown."
            : `Required for ${department.toLowerCase()} operations.`,
          requesterId: requester.id,
          createdAt,
          submittedAt: entry.status === "DRAFT" ? null : daysAhead(createdAt, 1),
          items: {
            create: lines.map((l) => ({
              name: l.item.name,
              quantity: dec(l.quantity),
              unit: l.item.unit,
              estimatedUnitPrice: dec(l.estimatedUnitPrice),
            })),
          },
        },
      });
      counts.requests++;

      // ----- demo quotation documents (processed live by the AI workflow) -----
      if (entry.demo) {
        for (const doc of entry.demo.documents) {
          const text = readFileSync(join(here, "seed-data", "quotations", doc.file), "utf8");
          await prisma.document.create({
            data: {
              organizationId: orgId,
              purchaseRequestId: pr.id,
              kind: "QUOTATION",
              status: "UPLOADED",
              title: `Quotation — ${doc.supplier}`,
              fileName: doc.file,
              mimeType: "text/markdown",
              sizeBytes: Buffer.byteLength(text),
              storageKey: `seed/quotations/${doc.file}`,
              textContent: text,
              uploadedById: users.procurement!.id,
            },
          });
          counts.documents++;
        }
        continue;
      }

      // ----- quotations for requests that reached comparison -----
      const quoted: PurchaseRequestStatus[] = ["AWAITING_APPROVAL", "APPROVED", "ORDERED"];
      if (!quoted.includes(entry.status)) {
        if (entry.status === "REJECTED") {
          await prisma.approval.create({
            data: {
              organizationId: orgId,
              purchaseRequestId: pr.id,
              approverId: users[pick(["approver", "approver2"] as const)]!.id,
              decision: "REJECTED",
              comment: pick(REJECT_REASONS),
              createdAt: daysAhead(createdAt, 3),
            },
          });
        }
        continue;
      }

      const category = lines[0]!.item.category;
      let candidates = [...suppliers.values()].filter((s) => s.seed.categories.includes(category));
      // Policy wants at least two quotations; where only one specialist exists,
      // a general trader from the supplier list quotes as well.
      if (candidates.length < 2) {
        const others = [...suppliers.values()].filter((s) => !candidates.includes(s)).sort((a, b) => b.seed.rating - a.seed.rating);
        candidates = [...candidates, ...others.slice(0, 2 - candidates.length)];
      }
      const quoteCount = Math.min(candidates.length, entry.status === "AWAITING_APPROVAL" ? 3 : 2);
      const quoting = [...candidates].sort(() => rand() - 0.5).slice(0, Math.max(1, quoteCount));

      const quotes: { id: string; supplierId: string; total: number; supplierName: string }[] = [];
      for (const s of quoting) {
        const priced = lines.map((l) => ({
          name: l.item.name,
          unit: l.item.unit,
          quantity: l.quantity,
          unitPrice: Math.round(l.item.unitPrice * s.seed.priceFactor * (0.95 + rand() * 0.1) * 100) / 100,
          taxRate: 18,
        }));
        const totals = computeTotals(priced);
        const q = await prisma.quotation.create({
          data: {
            organizationId: orgId,
            purchaseRequestId: pr.id,
            supplierId: s.id,
            reference: `Q-${number.slice(-4)}-${s.seed.name.slice(0, 3).toUpperCase()}`,
            subtotal: dec(totals.subtotal),
            taxAmount: dec(totals.taxAmount),
            total: dec(totals.total),
            deliveryDays: Math.max(2, s.seed.deliveryDays + between(-2, 4)),
            paymentTerms: s.seed.paymentTerm,
            validUntil: daysAhead(createdAt, 30),
            conditions: ["Prices include delivery to site"],
            extractionIssues: [],
            isVerified: true,
            createdAt: daysAhead(createdAt, 2),
            items: {
              create: priced.map((p) => ({
                name: p.name,
                unit: p.unit,
                quantity: dec(p.quantity),
                unitPrice: dec(p.unitPrice),
                taxRate: dec(p.taxRate),
              })),
            },
          },
        });
        quotes.push({ id: q.id, supplierId: s.id, total: totals.total, supplierName: s.seed.name });
        counts.quotations++;
      }

      if (entry.status === "AWAITING_APPROVAL") continue;

      // APPROVED / ORDERED: an approver chose the cheapest quotation.
      const chosen = [...quotes].sort((a, b) => a.total - b.total)[0]!;
      const approver = users[pick(["approver", "approver2"] as const)]!;
      const approvedAt = daysAhead(createdAt, between(4, 8));
      await prisma.approval.create({
        data: {
          organizationId: orgId,
          purchaseRequestId: pr.id,
          approverId: approver.id,
          decision: "APPROVED",
          comment: `Approved ${chosen.supplierName}: lowest total among ${quotes.length} quotation(s).`,
          selectedQuotationId: chosen.id,
          createdAt: approvedAt,
        },
      });

      if (entry.status === "ORDERED") {
        const poStatus = PO_STATUSES[poSeq % PO_STATUSES.length]!;
        await prisma.purchaseOrder.create({
          data: {
            organizationId: orgId,
            number: `PO-${YEAR}-${String(++poSeq).padStart(4, "0")}`,
            purchaseRequestId: pr.id,
            supplierId: chosen.supplierId,
            quotationId: chosen.id,
            status: poStatus,
            total: dec(chosen.total),
            snapshot: {
              purchaseRequest: { number, title },
              supplier: chosen.supplierName,
              quotationId: chosen.id,
              total: chosen.total,
              approvals: [{ approver: approver.name, decision: "APPROVED", at: approvedAt.toISOString() }],
              policyReferences: ["PROC-001 §2", "PROC-002 §1"],
            },
            createdById: users.procurement!.id,
            createdAt: daysAhead(approvedAt, 1),
          },
        });
        counts.orders++;
      }
    }
  }

  const users = await prisma.user.count();
  console.log(
    [
      `Seeded ${ORGS.length} organizations, ${users} users, ${counts.suppliers} suppliers,`,
      `${counts.requests} purchase requests, ${counts.quotations} quotations, ${counts.orders} purchase orders,`,
      `${counts.policies} policy and guideline documents, ${counts.contracts} historical contracts and ${counts.documents} quotation documents.`,
      `Demo password: ${DEMO_PASSWORD}`,
    ].join("\n"),
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
