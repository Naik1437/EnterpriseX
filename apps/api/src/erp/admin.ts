import { Role, type Prisma } from "@prisma/client";
import { z } from "zod";
import { amount, id } from "./workflow.js";
import { authorize, organizationScope, requireRule, type Actor, type Tx } from "./policy.js";

export const adminOperations = ["grant", "revoke", "approval-limit"] as const;
export async function manageAccess(tx: Tx, user: Actor, operation: typeof adminOperations[number], body: unknown, requestId: string) {
  const { organizationId } = user;
  await authorize(tx, user, "admin", "write", organizationScope(organizationId));
  let entityId: string;
  if (operation === "grant") {
    const input = z.object({ userId: id, role: z.enum(Role),
      branchId: id.nullable(), departmentId: id.nullable(), warehouseId: id.nullable(),
    }).strict().parse(body);
    requireRule(input.userId !== user.id, "CANNOT_CHANGE_OWN_GRANTS", 403);
    requireRule(input.branchId || (!input.departmentId && !input.warehouseId), "INVALID_SCOPE", 422);
    requireRule(await tx.user.count({ where: { id: input.userId, organizationId, active: true } }), "NOT_FOUND", 404);
    const record = await tx.grant.create({ data: { organizationId, ...input } });
    entityId = record.id;
  } else {
    const input = z.object({ grantId: id, limit: amount.optional() }).strict().parse(body);
    const grant = await tx.grant.findFirst({ where: { organizationId, id: input.grantId } });
    requireRule(grant, "NOT_FOUND", 404);
    requireRule(grant.userId !== user.id || operation === "approval-limit" && grant.role !== "ADMIN", "CANNOT_CHANGE_OWN_GRANTS", 403);
    entityId = grant.id;
    if (operation === "revoke") {
      await tx.approvalLimit.deleteMany({ where: { organizationId, grantId: grant.id } });
      await tx.grant.delete({ where: { id: grant.id } });
    } else {
      requireRule(input.limit && ["MANAGER","ADMIN"].includes(grant.role), "INVALID_LIMIT", 422);
      const { currency } = await tx.organization.findUniqueOrThrow({ where: { id: organizationId } });
      const identity = { organizationId, grantId: grant.id, module: "procurement", currency };
      await tx.approvalLimit.upsert({ where: { organizationId_grantId_module_currency: identity },
        create: { ...identity, amount: input.limit }, update: { amount: input.limit } });
    }
  }
  await tx.auditRecord.create({ data: { organizationId, actorId: user.id, entity: "grant", entityId,
    action: operation, requestId, details: z.record(z.string(), z.unknown()).parse(body) as Prisma.InputJsonObject } });
  return { id: entityId, action: operation };
}
