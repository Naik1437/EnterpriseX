import assert from "node:assert/strict";
import test from "node:test";
import { covers, roleModules } from "../src/access.js";
import { hashPassword, verifyPassword } from "../src/password.js";

test("passwords are salted and wrong credentials fail", async () => {
  const hash = await hashPassword("example password");
  assert.notEqual(hash, await hashPassword("example password"));
  assert.equal(await verifyPassword("example password", hash), true);
  assert.equal(await verifyPassword("wrong password", hash), false);
  assert.equal(await verifyPassword("example password", "malformed"), false);
});
test("resource coverage checks each dimension and rejects omitted restrictions", () => {
  const resource = { organizationId: "o", branchId: "b", departmentId: "d", warehouseId: "w" };
  assert.equal(covers(resource, resource), true);
  for (const key of Object.keys(resource)) assert.equal(covers(resource, { ...resource, [key]: "other" }), false);
  assert.equal(covers(resource, { ...resource, warehouseId: null }), false);
  assert.equal(covers({ ...resource, warehouseId: null }, resource), true);
  assert.equal(Object.keys(roleModules).length, 6);
  assert.equal(roleModules.WAREHOUSE.includes("inventory"), true);
});
