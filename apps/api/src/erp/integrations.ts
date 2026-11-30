import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authorize, requireRule, type Actor, type Tx } from "./policy.js";
import { documentInput, id } from "./schemas.js";

export async function authorizedInvoice(tx: Tx, user: Actor, invoiceId: string, action: string) {
  const invoice = await tx.invoice.findFirst({ where: { organizationId: user.organizationId, id: invoiceId },
    include: { purchaseOrder: true, salesOrder: true, invoiceLine_invoice: true } });
  const scope = invoice?.purchaseOrder ?? invoice?.salesOrder;
  requireRule(invoice && scope, "NOT_FOUND", 404);
  await authorize(tx, user, "finance", action, scope);
  return invoice;
}


export async function saveDocument(tx: Tx, user: Actor, body: unknown, requestId: string) {
  const input = documentInput.parse(body);
  await authorizedInvoice(tx, user, input.invoiceId, "write");
  const bytes = Buffer.from(input.content, "base64");
  requireRule(bytes.length <= 8192 && bytes.toString("base64") === input.content
    && bytes.subarray(0, 5).toString("ascii") === "%PDF-", "INVALID_DOCUMENT", 422);
  const documentId = randomUUID();
  const { organizationId } = user;
  await tx.$executeRaw`INSERT INTO "PrivateDocument" (id,"organizationId","invoiceId",name,content)
    VALUES (${documentId}::uuid,${organizationId}::uuid,${input.invoiceId}::uuid,${input.name},${bytes})`;
  await tx.auditRecord.create({ data: { organizationId, actorId: user.id, entity: "document", entityId: documentId, action: "upload", requestId } });
  return { id: documentId, name: input.name };
}

export async function loadDocument(tx: Tx, user: Actor, documentId: string) {
  const [record] = await tx.$queryRaw<{ invoiceId: string; name: string; content: Uint8Array }[]>`
    SELECT "invoiceId",name,content FROM "PrivateDocument" WHERE "organizationId"=${user.organizationId}::uuid AND id=${documentId}::uuid
  `;
  requireRule(record, "NOT_FOUND", 404);
  await authorizedInvoice(tx, user, record.invoiceId, "read");
  return record;
}

export async function invoiceEmail(tx: Tx, user: Actor, body: unknown, requestId: string) {
  const { invoiceId } = z.object({ invoiceId: id }).strict().parse(body);
  const invoice = await authorizedInvoice(tx, user, invoiceId, "write");
  const organizationId = user.organizationId;
  const job = await tx.backgroundJob.upsert({
    where: { organizationId_kind_key: { organizationId, kind: "invoice-email", key: invoiceId } },
    create: { organizationId, kind: "invoice-email", key: invoiceId,
      payload: { number: invoice.number, total: invoice.total.toFixed(4), currency: invoice.currency } },
    update: {},
  });
  await tx.auditRecord.create({ data: { organizationId, actorId: user.id, entity: "job", entityId: job.id, action: "queue-email", requestId } });
  return { id: job.id, state: job.state };
}

export async function retryEmail(tx: Tx, user: Actor, body: unknown, requestId: string) {
  const { jobId } = z.object({ jobId: id }).strict().parse(body);
  const organizationId = user.organizationId;
  const job = await tx.backgroundJob.findFirst({ where: { id: jobId, organizationId, kind: "invoice-email", state: "FAILED" } });
  requireRule(job, "JOB_NOT_RETRYABLE");
  await authorizedInvoice(tx, user, job.key, "write");
  const [delivery] = await tx.$queryRaw<{ state: string }[]>`SELECT state FROM "EmailDelivery" WHERE "jobId"=${jobId}::uuid`;
  requireRule(delivery?.state === "REJECTED", "DELIVERY_REQUIRES_REVIEW");
  await tx.backgroundJob.update({ where: { id: job.id }, data: { state: "QUEUED" } });
  await tx.auditRecord.create({ data: { organizationId, actorId: user.id, entity: "job", entityId: jobId, action: "retry-email", requestId } });
  return { id: jobId, state: "QUEUED" };
}

export const csvCell = (value: string) => '"' + (/^[=+@\-\t\r]/.test(value) ? "'" : "") + value.replaceAll('"', '""') + '"';
export function invoiceCsv(invoice: Awaited<ReturnType<typeof authorizedInvoice>>) {
  return ["Invoice,Line,Product,Quantity,Unit Price,Tax,Currency",
    ...invoice.invoiceLine_invoice.sort((a, b) => a.line - b.line).map(line =>
      [invoice.number, String(line.line), line.productId, String(line.quantity), line.unitPrice.toFixed(4), line.tax.toFixed(4), invoice.currency].map(csvCell).join(",")),
  ].join("\r\n");
}
export async function vendorMock(tx: Tx, user: Actor, code: string) {
  const permitted = await tx.permission.count({ where: { role: { in: user.grant_user.map(grant => grant.role) }, module: "vendors", action: "read" } });
  requireRule(permitted, "FORBIDDEN", 403);
  const vendor = await tx.vendor.findUnique({ where: { organizationId_code: { organizationId: user.organizationId, code } } });
  requireRule(vendor, "NOT_FOUND", 404);
  return { sandbox: true, vendorCode: vendor.code, acceptingOrders: vendor.active };
}

export async function jobs(tx: Tx, user: Actor) {
  await authorize(tx, user, "admin", "read", {
    organizationId: user.organizationId, branchId: null, departmentId: null, warehouseId: null,
  });
  return tx.backgroundJob.findMany({ where: { organizationId: user.organizationId }, take: 50, orderBy: { updatedAt: "desc" },
    select: { id: true, kind: true, state: true, attempts: true, updatedAt: true } });
}
