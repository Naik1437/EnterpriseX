import { z } from "zod";
import { amount, id, reference } from "./workflow.js";
import { decimal, postJournal } from "./ledger.js";
import { authorize, organizationScope, requireRule, type Actor, type Tx } from "./policy.js";

export const financeOperations = ["period", "close-period", "account", "journal", "reverse-journal"] as const;
type Operation = typeof financeOperations[number];
const date = z.iso.date().transform(value => new Date(value + "T00:00:00Z"));
export async function financeWrite(tx: Tx, user: Actor, operation: Operation, body: unknown, requestId: string) {
  const { organizationId } = user;
  await authorize(tx, user, "finance", "write", organizationScope(organizationId));
  const { currency } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
  const record = await (async () => {
    if (operation === "account") {
      const data = z.object({
        code: reference, name: z.string().trim().min(1).max(100),
        type: z.enum(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"]),
      }).strict().parse(body);
      return tx.account.create({ data: { ...data, organizationId } });
    }
    if (operation === "period") {
      const data = z.object({ code: reference, startsAt: date, endsAt: date }).strict().parse(body);
      requireRule(data.startsAt < data.endsAt, "INVALID_PERIOD", 422);
      const overlap = await tx.financialPeriod.count({
        where: { organizationId, startsAt: { lt: data.endsAt }, endsAt: { gt: data.startsAt } },
      });
      requireRule(!overlap, "PERIOD_OVERLAP");
      return tx.financialPeriod.create({ data: { ...data, organizationId } });
    }
    if (operation === "close-period") {
      const { periodId } = z.object({ periodId: id }).strict().parse(body);
      const period = await tx.financialPeriod.findFirst({ where: { organizationId, id: periodId } });
      requireRule(period && !period.closed, "PERIOD_UNAVAILABLE");
      return tx.financialPeriod.update({ where: { id: periodId }, data: { closed: true } });
    }
    if (operation === "reverse-journal") {
      const { journalId, effectiveAt } = z.object({ journalId: id, effectiveAt: date }).strict().parse(body);
      const original = await tx.journal.findFirst({
        where: { organizationId, id: journalId, status: "POSTED", reference: { startsWith: "MAN:" } },
        include: { journalLine_journal: { include: { account: true } } },
      });
      requireRule(original, "JOURNAL_NOT_REVERSIBLE", 422);
      requireRule(effectiveAt >= original.effectiveAt, "INVALID_REVERSAL_DATE", 422);
      return postJournal(tx, organizationId, "REV:" + original.id, currency, original.journalLine_journal.map(line => ({
        code: line.account.code, debit: line.credit, credit: line.debit,
      })), effectiveAt);
    }
    const input = z.object({
      reference, effectiveAt: date,
      lines: z.array(z.object({ code: reference, debit: amount, credit: amount }).strict()).min(2).max(60),
    }).strict().parse(body);
    const lines = input.lines.map(line => ({ code: line.code, debit: decimal(line.debit), credit: decimal(line.credit) }));
    requireRule(lines.every(line => line.debit.gt(0) !== line.credit.gt(0)), "INVALID_JOURNAL_LINE", 422);
    return postJournal(tx, organizationId, "MAN:" + input.reference, currency, lines, input.effectiveAt);
  })();
  await tx.auditRecord.create({ data: {
    organizationId, actorId: user.id, requestId, action: operation, entity: "finance", entityId: record.id,
  } });
  return record;
}
