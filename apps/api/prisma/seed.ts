import { db } from "../src/db.js";
import { roleModules } from "../src/access.js";
import { hashPassword } from "../src/password.js";

async function seed() {
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12 || process.env.ALLOW_SYNTHETIC_SEED !== "true") {
    throw new Error("Synthetic seed requires explicit opt-in and a password of at least 12 characters");
  }
  const passwordHash = await hashPassword(password);
  for (const fixture of ["DEMO", "DEMO-B"]) await db.$transaction(async tx => {
    const data = { code: fixture, name: fixture === "DEMO" ? "EnterpriseX Demonstration" : "Second Synthetic Organization", currency: "INR" };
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
    const alternate = { organizationId, branchId: branch.id, code: "ALT" };
    await tx.department.upsert({ where: { organizationId_branchId_code: alternate },
      create: { ...alternate, name: "Alternate Department" }, update: {} });
    await tx.warehouse.upsert({ where: { organizationId_branchId_code: alternate },
      create: { ...alternate, name: "Alternate Warehouse" }, update: {} });
    const regional = await tx.branch.upsert({ where: { organizationId_code: { organizationId, code: "REG" } },
      create: { organizationId, code: "REG", name: "Regional Office" }, update: {} });
    const regionalScope = { organizationId, branchId: regional.id, code: "OPS" };
    await tx.department.upsert({ where: { organizationId_branchId_code: regionalScope },
      create: { ...regionalScope, name: "Regional Operations" }, update: {} });
    await tx.warehouse.upsert({ where: { organizationId_branchId_code: regionalScope },
      create: { ...regionalScope, name: "Regional Warehouse" }, update: {} });
    for (const role of Object.keys(roleModules) as (keyof typeof roleModules)[]) {
      const email = (fixture === "DEMO" ? "" : "other-") + role.toLowerCase() + "@example.test";
      const user = await tx.user.upsert({ where: { email }, create: { email, passwordHash, organizationId }, update: {} });
      if (user.organizationId !== organizationId) throw new Error("Synthetic email belongs to another organization");
      const assigned = {
        organizationId, userId: user.id, role,
        branchId: role === "ADMIN" ? null : branch.id,
        departmentId: role === "MANAGER" ? department.id : null,
        warehouseId: role === "WAREHOUSE" ? warehouse.id : null,
      };
      const grant = await tx.grant.findFirst({ where: assigned }) ?? await tx.grant.create({ data: assigned });
      if (role === "MANAGER" || role === "ADMIN") {
        const limit = { organizationId, grantId: grant.id, module: "procurement", currency: "INR" };
        await tx.approvalLimit.upsert({
          where: { organizationId_grantId_module_currency: limit }, create: { ...limit, amount: "50000.0000" }, update: {},
        });
      }
      for (const module of roleModules[role]) {
        for (const action of ["read", "write"]) { const permission = { role, module, action };
        await tx.permission.upsert({ where: { role_module_action: permission }, create: permission, update: {} }); }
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
    await tx.customer.upsert({ where: { organizationId_code: { organizationId, code: "CUS-01" } },
      create: { organizationId, code: "CUS-01", name: "Demo Retail" }, update: {} });
    const year = new Date().getUTCFullYear();
    const period = { organizationId, code: String(year) };
    await tx.financialPeriod.upsert({ where: { organizationId_code: period }, create: { ...period,
      startsAt: new Date(Date.UTC(year,0,1)), endsAt: new Date(Date.UTC(year+1,0,1)) }, update: {} });
    for (const [code, name, type] of [["1000", "Cash", "ASSET"], ["2000", "Payables", "LIABILITY"], ["1100","Receivables","ASSET"], ["1200","Inventory","ASSET"], ["2100","Goods received not invoiced","LIABILITY"], ["4000","Sales revenue","REVENUE"], ["5000","Cost of goods sold","EXPENSE"], ["1300","Recoverable input tax","ASSET"], ["2200","Output tax payable","LIABILITY"]] as const) {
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
