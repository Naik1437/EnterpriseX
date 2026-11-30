import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { decimal, money, orderTotal, postJournal, stockBalance, sum } from "./ledger.js";
import { authorize, requireRule, type Actor, type Tx } from "./policy.js";

export const id = z.string().uuid();
export const reference = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,64}$/);
export const amount = z.string().regex(/^\d{1,12}(\.\d{1,4})?$/);
const quantity = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/).refine(value => decimal(value).gt(0));
export const scopeInput = z.object({ branchId: id, departmentId: id, warehouseId: id });
export const orderInput = scopeInput.extend({
  number: reference, partyId: id,
  lines: z.array(z.object({ productId: id, quantity, unitPrice: amount }).strict()).min(1).max(30),
}).strict();
export const operations = ["purchase", "sale", "submit", "approve", "reject", "receive", "fulfill", "purchase-invoice", "sales-invoice", "payment", "cancel", "reverse-receipt", "reverse-fulfillment"] as const;
type Operation = typeof operations[number];
type Context = { tx: Tx; user: Actor; requestId: string };

export async function executeWorkflow({ tx, user, requestId }: Context, operation: Operation, body: unknown) {
  const { organizationId, id: actorId } = user;
  const audit = (entity: string, entityId: string) => tx.auditRecord.create({
    data: { organizationId, actorId, entity, entityId, action: operation, requestId },
  });
  if (operation === "purchase" || operation === "sale") {
    const { partyId, lines, ...input } = orderInput.parse(body);
    const purchase = operation === "purchase";
    const scope = { organizationId, ...input };
    await authorize(tx, user, purchase ? "procurement" : "sales", "write", scope);
    const products = [...new Set(lines.map(line => line.productId))];
    requireRule(products.length === lines.length, "DUPLICATE_PRODUCT", 422);
    requireRule(await tx.product.count({ where: { organizationId, id: { in: products }, active: true } }) === products.length, "PRODUCT_UNAVAILABLE", 422);
    const prepared = lines.map((line, index) => ({ ...line, line: index + 1, quantity: decimal(line.quantity), unitPrice: decimal(line.unitPrice) }));
    requireRule(orderTotal(prepared).gt(0), "ZERO_ORDER_TOTAL", 422);
    const { currency } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
    const partyWhere = { organizationId, id: partyId };
    const party = purchase ? await tx.vendor.count({ where: { ...partyWhere, active: true } }) : await tx.customer.count({ where: partyWhere });
    requireRule(party, "PARTY_UNAVAILABLE", 422);
    const order = purchase
      ? await tx.purchaseOrder.create({ data: { ...scope, currency, vendorId: partyId, purchaseLine_order: { createMany: { data: prepared } } } })
      : await tx.salesOrder.create({ data: { ...scope, currency, customerId: partyId, salesLine_order: { createMany: { data: prepared } } } });
    await audit(operation, order.id);
    return order;
  }
  if (operation === "payment") {
    const input = z.object({ invoiceId: id, reference, amount }).strict().parse(body);
    const invoice = await tx.invoice.findFirst({ where: { id: input.invoiceId, organizationId }, include: { purchaseOrder: true, salesOrder: true } });
    const order = invoice?.purchaseOrder ?? invoice?.salesOrder;
    requireRule(invoice && order, "NOT_FOUND", 404);
    await authorize(tx, user, "finance", "write", order);
    const paid = await tx.payment.aggregate({ where: { organizationId, invoiceId: invoice.id }, _sum: { amount: true } });
    const value = decimal(input.amount);
    requireRule(invoice.status === "POSTED" && value.gt(0) && value.plus(paid._sum.amount ?? 0).lte(invoice.total), "INVALID_PAYMENT", 422);
    const payment = await tx.payment.create({ data: { ...input, organizationId, currency: invoice.currency, paidAt: new Date() } });
    await postJournal(tx, organizationId, "PAY:" + payment.id, invoice.currency, invoice.purchaseOrder
      ? [{ code: "2000", debit: value }, { code: "1000", credit: value }]
      : [{ code: "1000", debit: value }, { code: "1100", credit: value }]);
    await audit("payment", payment.id);
    return payment;
  }

  const input = z.object({
    orderId: id, number: reference.optional(), total: amount.optional(), direction: z.enum(["purchase", "sale"]).optional(),
  }).strict().parse(body);
  const sale = operation === "fulfill" || operation === "sales-invoice" || operation === "reverse-fulfillment" || (operation === "cancel" && input.direction === "sale");
  if (sale) {
    const order = await tx.salesOrder.findFirst({ where: { id: input.orderId, organizationId }, include: { salesLine_order: true } });
    requireRule(order, "NOT_FOUND", 404);
    await authorize(tx, user, operation === "sales-invoice" || operation === "reverse-fulfillment" ? "finance" : operation === "fulfill" ? "inventory" : "sales", "write", order);
    if (operation === "cancel") {
      requireRule(order.status === "DRAFT", "INVALID_STATE");
      await audit("sale", order.id);
      return tx.salesOrder.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
    }
    if (operation === "reverse-fulfillment") {
      requireRule(order.status === "POSTED" &&
        !(await tx.invoice.count({ where: { organizationId, salesOrderId: order.id } })), "REVERSAL_UNAVAILABLE");
      const movements = await tx.stockMovement.findMany({ where: {
        organizationId, sourceKey: { in: order.salesLine_order.map(line => "SALE:" + line.id) },
      } });
      requireRule(movements.length === order.salesLine_order.length, "MOVEMENT_MISMATCH");
      const costs = [];
      for (const movement of movements) {
        const value = (movement.extendedValue ?? money(movement.quantity.mul(movement.unitCost))).neg();
        costs.push(value);
        await tx.stockMovement.create({ data: { organizationId, warehouseId: order.warehouseId,
          productId: movement.productId, quantity: movement.quantity.neg(), unitCost: movement.unitCost,
          extendedValue: value, sourceKey: "REV:" + movement.id,
        } });
      }
      const cost = sum(costs);
      if (cost.gt(0)) await postJournal(tx, organizationId, "REV-ISSUE:" + order.id, order.currency, [
        { code: "1200", debit: cost }, { code: "5000", credit: cost },
      ]);
      await audit("sale", order.id);
      return tx.salesOrder.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
    }
    if (operation === "sales-invoice") {
      requireRule(order.status === "POSTED", "INVALID_STATE");
      return createInvoice(tx, order, order.salesLine_order, input, false, audit);
    }
    requireRule(order.status === "DRAFT", "INVALID_STATE");
    const costs = [];
    for (const line of order.salesLine_order) {
      const balance = await stockBalance(tx, organizationId, order.warehouseId, line.productId);
      requireRule(balance.quantity.gte(line.quantity), "INSUFFICIENT_STOCK");
      // Spread rounding over the issue. Entire depletion releases the exact remaining value.
      const value = line.quantity.eq(balance.quantity) ? balance.value : money(balance.value.mul(line.quantity).div(balance.quantity));
      const unitCost = money(value.div(line.quantity));
      await tx.stockMovement.create({ data: {
        organizationId, warehouseId: order.warehouseId, productId: line.productId,
        sourceKey: "SALE:" + line.id, quantity: line.quantity.neg(), unitCost, extendedValue: value.neg(),
      } });
      costs.push(value);
    }
    const cost = sum(costs);
    if (cost.gt(0)) await postJournal(tx, organizationId, "ISSUE:" + order.id, order.currency, [
      { code: "5000", debit: cost }, { code: "1200", credit: cost },
    ]);
    await audit("sale", order.id);
    return tx.salesOrder.update({ where: { id: order.id }, data: { status: "POSTED" } });
  }

  const order = await tx.purchaseOrder.findFirst({ where: { id: input.orderId, organizationId }, include: { purchaseLine_order: true } });
  requireRule(order, "NOT_FOUND", 404);
  const decision = operation === "approve" || operation === "reject";
  const module = decision ? "approvals" : operation === "receive" ? "inventory" : operation === "purchase-invoice" || operation === "reverse-receipt" ? "finance" : "procurement";
  const grants = await authorize(tx, user, module, "write", order);
  if (decision) {
    requireRule(order.status === "SUBMITTED", "INVALID_STATE");
    const created = await tx.auditRecord.findFirst({ where: { organizationId, entity: "purchase", entityId: order.id, action: "purchase" } });
    requireRule(created?.actorId && created.actorId !== user.id, "SELF_APPROVAL", 403);
    const limits = await tx.approvalLimit.count({ where: {
      organizationId, grantId: { in: grants.map(grant => grant.id) }, module: "procurement", currency: order.currency, amount: { gte: orderTotal(order.purchaseLine_order) },
    } });
    requireRule(limits, "APPROVAL_LIMIT", 403);
  }
  if (operation === "receive") {
    requireRule(order.status === "APPROVED" && input.number, "INVALID_STATE_OR_REFERENCE");
    const receipt = await tx.receipt.create({ data: { organizationId, orderId: order.id, number: input.number, receivedAt: new Date() } });
    for (const line of order.purchaseLine_order) {
      const received = await tx.receiptLine.create({ data: { organizationId, receiptId: receipt.id, purchaseLineId: line.id, quantity: line.quantity } });
      await tx.stockMovement.create({ data: {
        organizationId, warehouseId: order.warehouseId, productId: line.productId, receiptLineId: received.id,
        quantity: line.quantity, unitCost: line.unitPrice, sourceKey: "RECEIPT:" + received.id,
      } });
    }
    const cost = orderTotal(order.purchaseLine_order);
    await postJournal(tx, organizationId, "GRN:" + receipt.id, order.currency, [{ code: "1200", debit: cost }, { code: "2100", credit: cost }]);
    await tx.purchaseOrder.update({ where: { id: order.id }, data: { status: "POSTED" } });
    await audit("receipt", receipt.id);
    return receipt;
  }
  if (operation === "reverse-receipt") {
    requireRule(order.status === "POSTED" &&
      !(await tx.invoice.count({ where: { organizationId, purchaseOrderId: order.id } })), "REVERSAL_UNAVAILABLE");
    const movements = await tx.stockMovement.findMany({ where: { organizationId, receiptLine: { receipt: { orderId: order.id } } } });
    requireRule(movements.length === order.purchaseLine_order.length, "MOVEMENT_MISMATCH");
    for (const movement of movements) {
      const balance = await stockBalance(tx, organizationId, order.warehouseId, movement.productId);
      const value = movement.extendedValue ?? money(movement.quantity.mul(movement.unitCost));
      const remainingQuantity = balance.quantity.minus(movement.quantity);
      const remainingValue = balance.value.minus(value);
      requireRule(remainingQuantity.gte(0) && remainingValue.gte(0) &&
        (!remainingQuantity.eq(0) || remainingValue.eq(0)), "REVERSAL_STOCK_UNAVAILABLE");
      await tx.stockMovement.create({ data: { organizationId, warehouseId: order.warehouseId, productId: movement.productId,
        quantity: movement.quantity.neg(), unitCost: movement.unitCost, extendedValue: value.neg(), sourceKey: "REV:" + movement.id } });
    }
    const total = orderTotal(order.purchaseLine_order);
    await postJournal(tx, organizationId, "REV-GRN:" + order.id, order.currency, [{ code: "2100", debit: total }, { code: "1200", credit: total }]);
    await audit("purchase", order.id);
    return tx.purchaseOrder.update({ where: { id: order.id }, data: { status: "CANCELLED" } });
  }
  if (operation === "purchase-invoice") {
    requireRule(order.status === "POSTED", "INVALID_STATE");
    const received = await tx.receiptLine.groupBy({
      by: ["purchaseLineId"], where: { organizationId, receipt: { orderId: order.id } }, _sum: { quantity: true },
    });
    requireRule(order.purchaseLine_order.every(line => received.some(row => row.purchaseLineId === line.id && row._sum.quantity?.eq(line.quantity))), "RECEIPT_MISMATCH", 422);
    return createInvoice(tx, order, order.purchaseLine_order, input, true, audit);
  }
  const transitions = {
    submit: ["DRAFT", "SUBMITTED"], approve: ["SUBMITTED", "APPROVED"], reject: ["SUBMITTED", "REJECTED"], cancel: ["DRAFT", "CANCELLED"],
  } as const;
  requireRule(operation in transitions, "INVALID_OPERATION", 400);
  const [from, to] = transitions[operation as keyof typeof transitions];
  requireRule(order.status === from, "INVALID_STATE");
  await audit("purchase", order.id);
  return tx.purchaseOrder.update({ where: { id: order.id }, data: { status: to } });
}
async function createInvoice(
  tx: Tx, order: { id: string; organizationId: string; currency: string },
  lines: { line: number; productId: string; quantity: ReturnType<typeof decimal>; unitPrice: ReturnType<typeof decimal> }[],
  input: { number?: string; total?: string }, purchase: boolean,
  audit: (entity: string, entityId: string) => Promise<unknown>,
) {
  const { organizationId, currency } = order;
  const total = orderTotal(lines);
  requireRule(input.number && input.total !== undefined && total.eq(decimal(input.total)), "INVOICE_MISMATCH", 422);
  const invoice = await tx.invoice.create({ data: {
    organizationId, currency, number: input.number, total, status: "DRAFT",
    ...(purchase ? { purchaseOrderId: order.id } : { salesOrderId: order.id }),
    invoiceLine_invoice: { createMany: { data: lines.map(({ line, productId, quantity, unitPrice }) => ({ line, productId, quantity, unitPrice, tax: 0 } satisfies Prisma.InvoiceLineCreateManyInvoiceInput)) } },
  } });
  await postJournal(tx, organizationId, "INV:" + invoice.id, currency, purchase
    ? [{ code: "2100", debit: total }, { code: "2000", credit: total }]
    : [{ code: "1100", debit: total }, { code: "4000", credit: total }]);
  await audit("invoice", invoice.id);
  return tx.invoice.update({ where: { id: invoice.id }, data: { status: "POSTED" } });
}
