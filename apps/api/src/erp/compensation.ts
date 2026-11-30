import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";

import { authorizedInvoice } from "./integrations.js";
import { decimal, postJournal } from "./ledger.js";
import { requireRule, type Actor, type Tx } from "./policy.js";

export const compensationOperations = ["credit-note", "void-invoice", "reverse-payment"] as const;
import { compensationInput } from "./schemas.js";
export async function settlement(tx: Tx, organizationId: string, invoiceId: string) {
  const [row] = await tx.$queryRaw<{ paid: Prisma.Decimal; credited: boolean }[]>`
    SELECT COALESCE((SELECT SUM(p.amount) FROM "Payment" p
      WHERE p."organizationId"=${organizationId}::uuid AND p."invoiceId"=${invoiceId}::uuid
      AND NOT EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."paymentId"=p.id)),0) AS paid,
    EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."organizationId"=${organizationId}::uuid
      AND a."invoiceId"=${invoiceId}::uuid AND a."paymentId" IS NULL) AS credited
  `;
  return row;
}

export async function compensate(tx: Tx, user: Actor, operation: typeof compensationOperations[number], body: unknown, requestId: string) {
  const input = compensationInput.parse(body);
  const { organizationId } = user;
  const invoice = await authorizedInvoice(tx, user, input.invoiceId, "write");
  requireRule(invoice.status === "POSTED", "INVALID_STATE");
  const balance = await settlement(tx, organizationId, invoice.id);
  requireRule(!balance.credited, "INVOICE_ALREADY_REVERSED");
  const reversingPayment = operation === "reverse-payment";
  const payment = input.paymentId && reversingPayment ? await tx.payment.findFirst({
    where: { organizationId, invoiceId: invoice.id, id: input.paymentId },
  }) : null;
  requireRule(reversingPayment ? payment : !input.paymentId && balance.paid.eq(0), "SETTLEMENT_PREVENTS_REVERSAL");
  if (payment) {
    const bankMatches = await tx.$queryRaw<{ paymentId: string }[]>`SELECT "paymentId" FROM "BankMatch"
      WHERE "organizationId"=${organizationId}::uuid AND "paymentId"=${payment.id}::uuid`;
    requireRule(!bankMatches.length, "PAYMENT_ALREADY_RECONCILED");
  }
  const sourceReference = payment ? "PAY:" + payment.id : "INV:" + invoice.id;
  const source = await tx.journal.findUnique({
    where: { organizationId_reference: { organizationId, reference: sourceReference } },
    include: { journalLine_journal: { include: { account: true } } },
  });
  requireRule(source?.status === "POSTED", "POSTING_NOT_FOUND", 409);
  if (operation === "void-invoice") {
    requireRule(source.effectiveAt.toISOString().slice(0,10) === new Date().toISOString().slice(0,10)
      && !(await tx.payment.count({ where: { organizationId, invoiceId: invoice.id } })), "USE_CREDIT_NOTE");
  }
  const adjustmentId = randomUUID();
  const journal = await postJournal(tx, organizationId, "ADJ:" + adjustmentId, invoice.currency,
    source.journalLine_journal.map(line => ({ code: line.account.code, debit: line.credit, credit: line.debit })));
  const kind = payment ? "PAYMENT_REVERSAL" : operation === "void-invoice" ? "VOID" : "CREDIT_NOTE";
  const amount = payment?.amount ?? invoice.total;
  await tx.$executeRaw`INSERT INTO "FinancialAdjustment" (id,"organizationId","invoiceId","paymentId",kind,reference,reason,amount,"journalId")
    VALUES (${adjustmentId}::uuid,${organizationId}::uuid,${invoice.id}::uuid,${payment?.id ?? null}::uuid,
      ${kind},${input.reference},${input.reason},${amount},${journal.id}::uuid)`;
  await tx.auditRecord.create({ data: { organizationId, actorId: user.id, requestId, action: operation,
    entity: "invoice", entityId: invoice.id, details: { adjustmentId, journalId: journal.id } } });
  return { id: adjustmentId, kind, amount: decimal(amount).toFixed(4), journalId: journal.id };
}
export async function financePolicy(tx: Tx, organizationId: string) {
  const [row] = await tx.$queryRaw<{ taxRate: Prisma.Decimal; matchTolerance: Prisma.Decimal }[]>`
    SELECT "taxRate","matchTolerance" FROM "FinancePolicy" WHERE "organizationId"=${organizationId}::uuid
  `;
  return row ?? { taxRate: decimal(0), matchTolerance: decimal(0) };
}
