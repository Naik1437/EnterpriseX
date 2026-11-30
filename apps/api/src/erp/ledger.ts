import { Prisma } from "@prisma/client";
import { requireRule, type Tx } from "./policy.js";

Prisma.Decimal.set({ precision: 48 });
export const decimal = (value: string | Prisma.Decimal | number) => new Prisma.Decimal(value);
export const money = (value: Prisma.Decimal) => value.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
export const sum = (values: Prisma.Decimal[]) => values.reduce((total, value) => total.plus(value), decimal(0));
export const orderTotal = (lines: { quantity: Prisma.Decimal; unitPrice: Prisma.Decimal }[]) =>
  sum(lines.map(line => money(line.quantity.mul(line.unitPrice))));
type Entry = { code: string; debit?: Prisma.Decimal; credit?: Prisma.Decimal };

export async function postJournal(tx: Tx, organizationId: string, reference: string, currency: string, entries: Entry[], effectiveAt = new Date()) {
  const debits = sum(entries.map(entry => entry.debit ?? decimal(0)));
  const credits = sum(entries.map(entry => entry.credit ?? decimal(0)));
  requireRule(entries.length >= 2 && debits.gt(0) && debits.eq(credits), "UNBALANCED_JOURNAL", 422);
  const periods = await tx.financialPeriod.findMany({
    where: { organizationId, startsAt: { lte: effectiveAt }, endsAt: { gt: effectiveAt } }, take: 2,
  });
  requireRule(periods.length === 1 && !periods[0].closed, "PERIOD_UNAVAILABLE");
  const accounts = await tx.account.findMany({ where: { organizationId, code: { in: entries.map(entry => entry.code) } } });
  const accountByCode = new Map(accounts.map(account => [account.code, account.id]));
  const journal = await tx.journal.create({ data: {
    organizationId, reference, currency, periodId: periods[0].id, effectiveAt, status: "DRAFT",
  } });
  await tx.journalLine.createMany({ data: entries.map((entry, index) => {
    const accountId = accountByCode.get(entry.code);
    requireRule(accountId, "ACCOUNT_NOT_CONFIGURED");
    return { organizationId, journalId: journal.id, accountId, line: index + 1, debit: entry.debit ?? 0, credit: entry.credit ?? 0 };
  }) });
  return tx.journal.update({ where: { id: journal.id }, data: { status: "POSTED" } });
}
export async function stockBalance(tx: Tx, organizationId: string, warehouseId: string, productId: string) {
  const [row] = await tx.$queryRaw<{ quantity: Prisma.Decimal; value: Prisma.Decimal }[]>`
    SELECT COALESCE(SUM(quantity),0) AS quantity,
           COALESCE(SUM(COALESCE("extendedValue",ROUND(quantity * "unitCost",4))),0) AS value
    FROM "StockMovement" WHERE "organizationId"=${organizationId}::uuid
      AND "warehouseId"=${warehouseId}::uuid AND "productId"=${productId}::uuid
  `;
  return row;
}
