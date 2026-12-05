/**
 * Seed, part 1: organizations and users.
 * Suppliers, purchase requests, quotations, policies and purchase orders
 * are added in a later step.
 *
 * All data is fake. Every seeded user shares one demo password,
 * printed at the end and documented in the README.
 */
import { PrismaClient, type Role } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();
export const DEMO_PASSWORD = "Demo@1234";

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

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  for (const email of ["superadmin@procureai.test", "platform@procureai.test"]) {
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: { email, name: "Platform Admin", role: "SUPER_ADMIN", passwordHash },
    });
  }

  for (const org of ORGS) {
    const organization = await prisma.organization.upsert({
      where: { slug: org.slug },
      update: {},
      create: { slug: org.slug, name: org.name },
    });

    for (const [i, member] of ORG_TEAM.entries()) {
      const email = `${member.key}@${org.slug}.test`;
      await prisma.user.upsert({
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
    }
  }

  const count = await prisma.user.count();
  console.log(`Seeded ${ORGS.length} organizations and ${count} users. Demo password: ${DEMO_PASSWORD}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
