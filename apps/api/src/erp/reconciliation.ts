import { bankInput } from "./schemas.js";
import { decimal } from "./ledger.js";
import { authorize, organizationScope, type Actor, type Tx } from "./policy.js";

export async function reconcileBank(tx: Tx, user: Actor, raw: unknown, requestId: string) {
  const { organizationId } = user;
  await authorize(tx, user, "finance", "write", organizationScope(organizationId));
  const input = bankInput.parse(raw);

  const outcomes = [];
  for (const line of input.lines) {
    const payment = await tx.payment.findUnique({ where: { organizationId_reference: { organizationId, reference: line.paymentReference } } });
    if (!payment) { outcomes.push({ reference: line.bankReference, status: "UNMATCHED" }); continue; }
    const cash = await tx.journalLine.findMany({ where: { organizationId,
      journal: { reference: "PAY:" + payment.id, status: "POSTED" }, account: { code: "1000" },
    } });
    const reversed = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "FinancialAdjustment" WHERE "paymentId"=${payment.id}::uuid`;
    if (reversed.length || cash.length !== 1 || !cash[0].debit.minus(cash[0].credit).eq(decimal(line.amount))
      || line.date < payment.paidAt.toISOString().slice(0,10)) {
      outcomes.push({ reference: line.bankReference, status: "MISMATCH" }); continue;
    }
    const inserted = await tx.$executeRaw`INSERT INTO "BankMatch" ("organizationId","paymentId","bankReference","bankDate",amount)
      VALUES (${organizationId}::uuid,${payment.id}::uuid,${line.bankReference},${line.date}::date,${line.amount}::numeric)
      ON CONFLICT DO NOTHING`;
    outcomes.push({ reference: line.bankReference, status: inserted ? "MATCHED" : "ALREADY_MATCHED" });
    if (inserted) await tx.auditRecord.create({ data: { organizationId, actorId: user.id, action: "bank-match",
      entity: "payment", entityId: payment.id, requestId } });
  }
  return outcomes;
}
