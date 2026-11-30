import type { Prisma } from "@prisma/client";
import type { actor } from "../auth.js";
import { covers, type Scope } from "../access.js";

export type Actor = NonNullable<Awaited<ReturnType<typeof actor>>>;
export type Tx = Prisma.TransactionClient;
export class BusinessError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export function requireRule(condition: unknown, code: string, status = 409): asserts condition {
  if (!condition) throw new BusinessError(status, code);
}
export async function authorize(tx: Tx, user: Actor, module: string, action: string, scope: Scope) {
  const grants = user.grant_user.filter(grant => covers(grant, scope));
  const permitted = await tx.permission.findMany({ where: {
    role: { in: grants.map(grant => grant.role) }, module, action,
  } });
  const allowed = grants.filter(grant => permitted.some(permission => permission.role === grant.role));
  requireRule(allowed.length, "FORBIDDEN", 403);
  return allowed;
}
export const organizationScope = (organizationId: string): Scope => ({
  organizationId, branchId: null, departmentId: null, warehouseId: null,
});
export function scopedFilters(user: Actor, roles: readonly string[]) {
  return user.grant_user.filter(grant => roles.includes(grant.role)).map(grant => ({
    ...(grant.branchId ? { branchId: grant.branchId } : {}),
    ...(grant.departmentId ? { departmentId: grant.departmentId } : {}),
    ...(grant.warehouseId ? { warehouseId: grant.warehouseId } : {}),
  }));
}
