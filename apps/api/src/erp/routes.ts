import { taxPolicyInput } from "./schemas.js";
import { adminOperations, manageAccess } from "./admin.js";
import { fetchVendorStatus } from "./vendor-http.js";
import { reconcileBank } from "./reconciliation.js";
import { compensate, compensationOperations } from "./compensation.js";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { z } from "zod";
import { actor } from "../auth.js";
import { db } from "../db.js";
import { financeOperations, financeWrite } from "./finance.js";
import { authorizedInvoice, invoiceCsv, invoiceEmail, jobs, loadDocument, retryEmail, saveDocument, vendorMock } from "./integrations.js";
import { authorize, organizationScope, requireRule, scopedFilters, type Actor, type Tx } from "./policy.js";
import { executeWorkflow, id, operations, reference } from "./workflow.js";

export const erp = Router();
erp.use(async (req, res, next) => {
  const user = await actor(req.cookies.erp_access);
  requireRule(user, "UNAUTHORIZED", 401);
  if (req.method !== "GET") {
    const origin = req.get("origin") ?? "";
    requireRule(origin && process.env.WEB_ORIGIN?.split(",").includes(origin), "ORIGIN_DENIED", 403);
  }
  res.setHeader("Cache-Control", "no-store");
  res.locals.user = user;
  next();
});
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}
async function mutate(user: Actor, operation: string, key: string, body: unknown, action: (tx: Tx, currentActor: Actor) => Promise<unknown>) {

  const identity = { organizationId: user.organizationId, actorId: user.id, operation, key };
  return db.$transaction(async tx => {
    // One lock orders every ERP mutation within a tenant, including stock checks and payment sums.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"erp:" + user.organizationId},0))::text`;
    const grants = await tx.grant.findMany({ where: { organizationId: user.organizationId, userId: user.id }, orderBy: { id: "asc" } });
    const permissions = await tx.permission.findMany({ where: { role: { in: grants.map(grant => grant.role) } }, orderBy: { id: "asc" } });
    const requestHash = createHash("sha256").update(canonical({ body, grants, permissions })).digest("hex");
    const currentActor = { ...user, grant_user: grants };
    const existing = await tx.idempotency.findUnique({ where: { organizationId_actorId_operation_key: identity } });
    if (existing) {
      requireRule(existing.requestHash === requestHash, "IDEMPOTENCY_CONFLICT");
      return existing.response;
    }
    const result = JSON.parse(JSON.stringify(await action(tx, currentActor))) as Prisma.InputJsonValue;
    await tx.idempotency.create({ data: { ...identity, requestHash, response: result } });
    return result;
  }, { timeout: 12000, maxWait: 5000 });
}
erp.post("/workflow/:operation", async (req, res) => {
  const operation = z.enum(operations).parse(req.params.operation);
  const key = reference.parse(req.get("idempotency-key"));
  const user: Actor = res.locals.user;
  const data = await mutate(user, operation, key, req.body, (tx, currentActor) => executeWorkflow({ tx, user: currentActor, requestId: res.locals.requestId }, operation, req.body));
  res.json({ data });
});

const datasets = ["purchase", "sale", "approvals", "receiving", "fulfillment", "invoice", "payment", "vendor", "customer", "product", "stock", "account", "period", "journal", "audit", "scope", "summary", "billable-purchase", "billable-sale"] as const;
export const datasetPermissions = {
  purchase: "procurement", sale: "sales", approvals: "approvals", receiving: "inventory", fulfillment: "inventory",
  "billable-purchase": "finance", "billable-sale": "finance", invoice: "finance", payment: "finance", vendor: "vendors", customer: "sales", product: "inventory", stock: "inventory",
  account: "finance", period: "finance", journal: "finance", audit: "admin", scope: "admin", summary: "executive",
} as const;
const sharedModules = {
  vendor: ["vendors", "procurement"], customer: ["sales"], product: ["procurement", "sales", "inventory"],
  scope: ["procurement", "sales", "inventory", "approvals", "finance", "admin"],
};
const pagination = z.object({ page: z.coerce.number().int().min(1).max(500).default(1), q: z.string().trim().max(64).default("") });
erp.get("/records/:dataset", async (req, res) => {
  const dataset = z.enum(datasets).parse(req.params.dataset);
  const { page, q } = pagination.parse(req.query);
  const user: Actor = res.locals.user;
  const { organizationId } = user;
  const readModules = dataset in sharedModules
    ? sharedModules[dataset as keyof typeof sharedModules] : [datasetPermissions[dataset]];
  const roles = await db.permission.findMany({ where: {
    role: { in: user.grant_user.map(grant => grant.role) }, action: "read", module: { in: [...readModules] },
  } });
  const filters = scopedFilters(user, roles.map(permission => permission.role));
  requireRule(filters.length, "FORBIDDEN", 403);
  const orgWide = filters.some(filter => Object.keys(filter).length === 0);
  const orderScope = { organizationId, ...(orgWide ? {} : { OR: filters }) };
  const match = { contains: q, mode: "insensitive" as const };
  const paging = { skip: (page - 1) * 20, take: 21, orderBy: { id: "asc" as const } };
  const invoiceScope = { organizationId, OR: [{ purchaseOrder: orderScope }, { salesOrder: orderScope }] };
  let data: unknown[];
  switch (dataset) {
    case "purchase": case "approvals": case "receiving": case "billable-purchase":
      data = await db.purchaseOrder.findMany({ ...paging, where: {
        ...orderScope, number: match, ...(dataset === "approvals" ? { status: "SUBMITTED" } : dataset === "receiving" ? { status: "APPROVED" } : dataset === "billable-purchase" ? { status: "POSTED", invoice_purchaseOrder: { none: {} } } : {}),
      }, include: { purchaseLine_order: true } });
      break;
    case "sale": case "fulfillment": case "billable-sale":
      data = await db.salesOrder.findMany({ ...paging, where: { ...orderScope, number: match, ...(dataset === "fulfillment" ? { status: "DRAFT" } : dataset === "billable-sale" ? { status: "POSTED", invoice_salesOrder: { none: {} } } : {}) }, include: { salesLine_order: true } });
      break;
    case "invoice":
      data = await db.invoice.findMany({ ...paging, where: { ...invoiceScope, number: match } });
      break;
    case "payment":
      data = await db.payment.findMany({ ...paging, where: { organizationId, invoice: invoiceScope, reference: match } });
      break;
    case "vendor": data = await db.vendor.findMany({ ...paging, where: { organizationId, name: match } }); break;
    case "customer": data = await db.customer.findMany({ ...paging, where: { organizationId, name: match } }); break;
    case "product": data = await db.product.findMany({ ...paging, where: { organizationId, name: match } }); break;
    case "account": data = await db.account.findMany({ ...paging, where: { organizationId, name: match } }); break;
    case "period": data = await db.financialPeriod.findMany({ ...paging, where: { organizationId, code: match } }); break;
    case "journal":
      requireRule(orgWide, "FORBIDDEN", 403);
      data = await db.journal.findMany({ ...paging, where: { organizationId, reference: match }, include: { journalLine_journal: true } });
      break;
    case "audit":
      requireRule(orgWide, "FORBIDDEN", 403);
      data = await db.auditRecord.findMany({ ...paging, orderBy: [{ createdAt: "desc" }, { id: "asc" }], where: { organizationId, action: match } });
      break;
    case "stock":
      requireRule(filters.some(filter => !filter.departmentId), "FORBIDDEN", 403);
      data = await db.stockMovement.findMany({ ...paging, where: {
        organizationId, AND: [{ OR: [{ sourceKey: match }, { product: { sku: match } }, { product: { name: match } }] }], ...(orgWide ? {} : { OR: filters.filter(filter => !filter.departmentId).map(filter => ({
          ...(filter.branchId ? { warehouse: { branchId: filter.branchId } } : {}),
          ...(filter.warehouseId ? { warehouseId: filter.warehouseId } : {}),
        })) }),
      }, include: { product: { select: { sku: true, name: true } }, warehouse: { select: { code: true } } } });
      break;
    case "scope": {
      const branches = await db.branch.findMany({ ...paging, where: {
        organizationId, name: match, ...(orgWide ? {} : { OR: filters.map(filter => ({ id: filter.branchId })) }),
      }, include: { department_branch: true, warehouse_branch: true } });
      data = branches.map(branch => ({
        id: branch.id, name: branch.name,
        departments: branch.department_branch.filter(department => filters.some(filter => (!filter.branchId || filter.branchId === branch.id) && (!filter.departmentId || filter.departmentId === department.id))),
        warehouses: branch.warehouse_branch.filter(warehouse => filters.some(filter => (!filter.branchId || filter.branchId === branch.id) && (!filter.warehouseId || filter.warehouseId === warehouse.id))),
      }));
      break;
    }
    case "summary": {
      requireRule(process.env.FINANCE_URL && process.env.FINANCE_SERVICE_KEY, "REPORTING_UNAVAILABLE", 503);
      const input = { organization_id: organizationId, scopes: filters.map(filter => ({
        branch_id: filter.branchId, department_id: filter.departmentId, warehouse_id: filter.warehouseId,
      })) };
      const report = await fetch(new URL("/api/v1/reports/consolidated", process.env.FINANCE_URL), {
        method: "POST", headers: { "content-type": "application/json", "x-service-key": process.env.FINANCE_SERVICE_KEY },
        body: JSON.stringify(input), signal: AbortSignal.timeout(4500),
      }).catch(() => null);
      requireRule(report?.ok, "REPORTING_UNAVAILABLE", 503);
      data = [(await report.json()).data];
      break;
    }
  }
  res.json({ data: data.slice(0, 20), page, hasNext: data.length > 20 });
});

erp.post("/records/:dataset", async (req, res) => {
  const dataset = z.enum(["vendor", "customer", "product"]).parse(req.params.dataset);
  const user: Actor = res.locals.user;
  const { organizationId } = user;
  const key = reference.parse(req.get("idempotency-key"));
  const input = z.object({ code: reference, name: z.string().trim().min(1).max(120), unit: reference.optional() }).strict().parse(req.body);
  const data = await mutate(user, "create-" + dataset, key, req.body, async (tx, currentActor) => {
    const actionModule = { vendor: "vendors", customer: "sales", product: "admin" }[dataset];
    const grants = currentActor.grant_user.filter(grant => !grant.branchId && !grant.departmentId && !grant.warehouseId);
    requireRule(await tx.permission.count({ where: { module: actionModule, action: "write", role: { in: grants.map(grant => grant.role) } } }), "FORBIDDEN", 403);
    const { code, name } = input;
    const record = dataset === "vendor" ? await tx.vendor.create({ data: { organizationId, code, name } })
      : dataset === "customer" ? await tx.customer.create({ data: { organizationId, code, name } })
      : await tx.product.create({ data: { organizationId, sku: code, name, unit: input.unit ?? "EA" } });
    await tx.auditRecord.create({ data: { organizationId, actorId: user.id, action: "create", entity: dataset, entityId: record.id, requestId: res.locals.requestId } });
    return record;
  });
  res.json({ data });
});

erp.post("/finance/:operation", async (req, res) => {
  const operation = z.enum(financeOperations).parse(req.params.operation);
  const key = reference.parse(req.get("idempotency-key"));
  const user: Actor = res.locals.user;
  const data = await mutate(user, "finance-" + operation, key, req.body,
    (tx, currentActor) => financeWrite(tx, currentActor, operation, req.body, res.locals.requestId));
  res.json({ data });
});

erp.post("/integrations/journal-import", async (req, res) => {
  const user: Actor = res.locals.user;
  const input = z.object({ reference, effectiveAt: z.iso.date(), csv: z.string().min(20).max(12000) }).strict().parse(req.body);
  const key = reference.parse(req.get("idempotency-key"));
    await authorize(db, user, "finance", "write", organizationScope(user.organizationId));
    requireRule(process.env.FINANCE_URL && process.env.FINANCE_SERVICE_KEY, "PROCESSING_UNAVAILABLE", 503);
    const response = await fetch(new URL("/api/v1/journal/import", process.env.FINANCE_URL), {
      method: "POST", headers: { "content-type": "application/json", "x-service-key": process.env.FINANCE_SERVICE_KEY! },
      body: JSON.stringify({ csv: input.csv }), signal: AbortSignal.timeout(2500),
    }).catch(() => null);
    requireRule(response && response.status < 500, "PROCESSING_UNAVAILABLE", 503);
    requireRule(response.ok, "INVALID_ACCOUNTING_CSV", 422);
    const { data } = await response.json();
    const result = await mutate(user, "integration-journal-import", key, req.body, (tx, currentActor) => financeWrite(tx, currentActor, "journal", { reference: input.reference, effectiveAt: input.effectiveAt, lines: data }, res.locals.requestId));
  res.json({ data: result });
});

erp.post("/integrations/:operation", async (req, res) => {
  const operation = z.enum(["document", "email", "retry-email"]).parse(req.params.operation);
  const user: Actor = res.locals.user;
  const handlers = { document: saveDocument, email: invoiceEmail, "retry-email": retryEmail };
  const data = await mutate(user, "integration-" + operation, reference.parse(req.get("idempotency-key")), req.body,
    (tx, currentActor) => handlers[operation](tx, currentActor, req.body, res.locals.requestId));
  res.json({ data });
});
erp.get("/integrations/documents/:id", async (req, res) => {
  const record = await loadDocument(db, res.locals.user, id.parse(req.params.id));
  res.setHeader("Content-Disposition", 'attachment; filename="' + record.name + '"');
  res.type("application/pdf").send(Buffer.from(record.content));
});
erp.get("/integrations/invoices/:id/csv", async (req, res) => {
  const invoice = await authorizedInvoice(db, res.locals.user, id.parse(req.params.id), "read");
  res.attachment("invoice.csv").type("text/csv").send(invoiceCsv(invoice));
});
erp.get("/integrations/vendors/:code", async (req, res) => {
  const vendor = await vendorMock(db, res.locals.user, reference.parse(req.params.code));
  const remote = await fetchVendorStatus(vendor.vendorCode);
  res.json({ data: { ...remote, acceptingOrders: vendor.acceptingOrders && remote.acceptingOrders } });
});
erp.get("/integrations/jobs", async (_, res) => {
  res.json({ data: await jobs(db, res.locals.user) });
});

erp.get("/metrics", async (_, res) => {
  const user: Actor = res.locals.user;
  await authorize(db, user, "admin", "read", organizationScope(user.organizationId));
  const [jobs, audits] = await Promise.all([
    db.backgroundJob.groupBy({ by: ["state"], where: { organizationId: user.organizationId }, _count: true }),
    db.auditRecord.count({ where: { organizationId: user.organizationId, createdAt: { gte: new Date(Date.now() - 86400000) } } }),
  ]);
  res.json({ data: { jobs: Object.fromEntries(jobs.map(job => [job.state, job._count])), mutationsLast24Hours: audits } });
});


erp.post("/compensation/:operation", async (req, res) => {
  const operation = z.enum(compensationOperations).parse(req.params.operation);
  const user: Actor = res.locals.user;
  const data = await mutate(user, operation, reference.parse(req.get("idempotency-key")), req.body,
    (tx, currentActor) => compensate(tx, currentActor, operation, req.body, res.locals.requestId));
  res.json({ data });
});
erp.post("/tax-policy", async (req, res) => {
  const user: Actor = res.locals.user;
  const { taxRate, matchTolerance } = taxPolicyInput.parse(req.body);
  const data = await mutate(user, "tax-policy", reference.parse(req.get("idempotency-key")), req.body, async (tx, currentActor) => {
    await authorize(tx, currentActor, "finance", "write", organizationScope(user.organizationId));
    await tx.$executeRaw`INSERT INTO "FinancePolicy" ("organizationId","taxRate","matchTolerance")
      VALUES (${user.organizationId}::uuid,${taxRate}::numeric,${matchTolerance}::numeric)
      ON CONFLICT ("organizationId") DO UPDATE SET "taxRate"=EXCLUDED."taxRate","matchTolerance"=EXCLUDED."matchTolerance"`;
    await tx.auditRecord.create({data:{organizationId:user.organizationId,actorId:user.id,entity:"finance-policy",
      entityId:user.organizationId, action:"configure-tax",requestId:res.locals.requestId}});
    return { taxRate, matchTolerance };
  });
  res.json({ data });
});

erp.post("/bank-reconciliation", async (req, res) => {
  const user: Actor = res.locals.user;
  const data = await mutate(user, "bank-reconciliation", reference.parse(req.get("idempotency-key")), req.body,
    (tx, currentActor) => reconcileBank(tx, currentActor, req.body, res.locals.requestId));
  res.json({ data });
});

erp.get("/access/users", async (_, res) => {
  const user: Actor = res.locals.user;
  await authorize(db, user, "admin", "read", organizationScope(user.organizationId));
  const data = await db.user.findMany({ where: { organizationId: user.organizationId, active: true },
    take: 100, orderBy: { email: "asc" },
    select: { id: true, email: true, grant_user: { include: { approvalLimit_grant: true } } } });
  res.json({ data });
});
erp.post("/access/:operation", async (req, res) => {
  const operation = z.enum(adminOperations).parse(req.params.operation);
  const user: Actor = res.locals.user;
  const data = await mutate(user, "access-" + operation, reference.parse(req.get("idempotency-key")), req.body,
    (tx, currentActor) => manageAccess(tx, currentActor, operation, req.body, res.locals.requestId));
  res.json({ data });
});
