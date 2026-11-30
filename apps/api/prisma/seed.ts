import { db } from "../src/db.js";
import { roleModules } from "../src/access.js";
import { hashPassword } from "../src/password.js";

async function seed() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12 || process.env.ALLOW_SYNTHETIC_SEED !== "true") {
    throw new Error("Synthetic seed requires explicit opt-in and a password of at least 12 characters");
  }
  const passwordHash = await hashPassword(password);
  await db.$transaction(async tx => {
    const data = { code: "DEMO", name: "EnterpriseX Demonstration", currency: "INR" };
    const { id: organizationId } = await tx.organization.upsert({ where: { code: data.code }, create: data, update: {} });
    const branch = await tx.branch.upsert({
      where: { organizationId_code: { organizationId, code: "HQ" } },
      create: { organizationId, code: "HQ", name: "Demo Headquarters" }, update: {},
    });
    const branchScope = { organizationId, branchId: branch.id, code: "OPS" };
    const department = await tx.department.upsert({
      where: { organizationId_branchId_code: branchScope },
      create: { ...branchScope, name: "Operations" }, update: {},
    });
    const warehouse = await tx.warehouse.upsert({
      where: { organizationId_branchId_code: branchScope },
      create: { ...branchScope, name: "Main Warehouse" }, update: {},
    });
    for (const role of Object.keys(roleModules) as (keyof typeof roleModules)[]) {
      const email = role.toLowerCase() + "@example.test";
      const user = await tx.user.upsert({ where: { email }, create: { email, passwordHash, organizationId }, update: {} });
      if (user.organizationId !== organizationId) throw new Error("Synthetic email belongs to another organization");
      const assigned = {
        organizationId, userId: user.id, role,
        branchId: role === "ADMIN" ? null : branch.id,
        departmentId: role === "MANAGER" ? department.id : null,
        warehouseId: role === "WAREHOUSE" ? warehouse.id : null,
      };
      const grant = await tx.grant.findFirst({ where: assigned }) ?? await tx.grant.create({ data: assigned });
      if (role === "MANAGER") {
        const limit = { organizationId, grantId: grant.id, module: "procurement", currency: "INR" };
        await tx.approvalLimit.upsert({
          where: { organizationId_grantId_module_currency: limit }, create: { ...limit, amount: "50000.0000" }, update: {},
        });
      }
      for (const module of roleModules[role]) {
        const permission = { role, module, action: "read" };
        await tx.permission.upsert({ where: { role_module_action: permission }, create: permission, update: {} });
      }
    }
    await tx.product.upsert({
      where: { organizationId_sku: { organizationId, sku: "DEMO-01" } },
      create: { organizationId, sku: "DEMO-01", name: "Packing carton", unit: "EA" }, update: {},
    });
    await tx.vendor.upsert({
      where: { organizationId_code: { organizationId, code: "SUP-01" } },
      create: { organizationId, code: "SUP-01", name: "Demo Packaging Supply" }, update: {},
    });
    for (const [code, name, type] of [["1000", "Cash", "ASSET"], ["2000", "Payables", "LIABILITY"]] as const) {
      await tx.account.upsert({
        where: { organizationId_code: { organizationId, code } }, create: { organizationId, code, name, type }, update: {},
      });
    }
  }, { timeout: 15000 });
}
seed().catch(error => {
  console.error(error instanceof Error ? error.name : "Seed failed");
  process.exitCode = 1;
}).finally(() => db.$disconnect());
