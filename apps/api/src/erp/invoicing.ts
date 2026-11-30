import type { Prisma } from "@prisma/client";
import { financePolicy } from "./compensation.js";
import { decimal, money, orderTotal, postJournal, sum } from "./ledger.js";
import { requireRule, type Tx } from "./policy.js";

export async function createInvoice(
  tx: Tx, order: { id: string; organizationId: string; currency: string },
  lines: { line: number; productId: string; quantity: ReturnType<typeof decimal>; unitPrice: ReturnType<typeof decimal> }[],
  input: { number?: string; vendorReference?: string; total?: string }, purchase: boolean,
  audit: (entity: string, entityId: string, details?: Prisma.InputJsonObject) => Promise<unknown>,
) {
  const { organizationId, currency } = order;
  const net = orderTotal(lines);
  const policy = await financePolicy(tx, organizationId);
  const taxes = lines.map(line => money(money(line.quantity.mul(line.unitPrice)).mul(policy.taxRate).div(100)));
  const tax = sum(taxes);
  const total = net.plus(tax);
  requireRule(input.number && input.total !== undefined && total.minus(decimal(input.total)).abs().lte(purchase ? policy.matchTolerance : decimal(0)), "INVOICE_MISMATCH", 422);
  const invoice = await tx.invoice.create({ data: {
    organizationId, currency, number: input.number, total, status: "DRAFT",
    ...(purchase ? { purchaseOrderId: order.id } : { salesOrderId: order.id }),
    invoiceLine_invoice: { createMany: { data: lines.map(({ line, productId, quantity, unitPrice }, index) => ({ line, productId, quantity, unitPrice, tax: taxes[index] } satisfies Prisma.InvoiceLineCreateManyInvoiceInput)) } },
  } });
  if (purchase) {
    const source = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, select: { vendorId: true } });
    await tx.$executeRaw`UPDATE "Invoice" SET "vendorReference"=${input.vendorReference ?? input.number},
      "vendorPartyId"=${source.vendorId}::uuid WHERE id=${invoice.id}::uuid`;
  }
  await postJournal(tx, organizationId, "INV:" + invoice.id, currency, purchase
    ? [{ code: "2100", debit: net }, { code: "2000", credit: total }, ...(tax.gt(0) ? [{ code: "1300", debit: tax }] : [])]
    : [{ code: "1100", debit: total }, { code: "4000", credit: net }, ...(tax.gt(0) ? [{ code: "2200", credit: tax }] : [])]);
  await audit("invoice", invoice.id, { declared: input.total, booked: total.toFixed(4), variance: decimal(input.total).minus(total).toFixed(4) });
  return tx.invoice.update({ where: { id: invoice.id }, data: { status: "POSTED" } });
}
