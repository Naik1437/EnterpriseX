export const modules = ["procurement", "vendors", "inventory", "sales", "finance", "approvals", "executive", "admin"] as const;
export const roleModules = {
  PROCUREMENT: ["procurement", "vendors"],
  WAREHOUSE: ["inventory"],
  SALES: ["sales"],
  FINANCE: ["finance", "executive"],
  MANAGER: ["approvals", "executive"],
  ADMIN: modules,
} as const;

export type Scope = {
  organizationId: string;
  branchId: string | null;
  departmentId: string | null;
  warehouseId: string | null;
};

export function covers(grant: Scope, resource: Scope) {
  return grant.organizationId === resource.organizationId &&
    (["branchId", "departmentId", "warehouseId"] as const).every(
      key => grant[key] === null || grant[key] === resource[key],
    );
}
