import assert from "node:assert/strict";
import test from "node:test";
import { createHmac, randomUUID } from "node:crypto";

const base = "http://localhost:4008/api/v1";
const origin = "http://localhost:3008";
async function login(name) {
  const response = await fetch(base + "/auth/login", {
    method: "POST", headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ email: name + "@example.test", password: process.env.SEED_PASSWORD }),
  });
  assert.equal(response.status, 204, name);
  return response.headers.getSetCookie().map(cookie => cookie.split(";")[0]).join("; ");
}
async function call(cookie, path, body, key = randomUUID()) {
  const response = await fetch(base + "/erp/" + path, {
    method: body ? "POST" : "GET", headers: { origin, cookie, "content-type": "application/json", "idempotency-key": key },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response));
  return response.data;
}
const scope = (branch, department = "OPS", warehouse = "OPS") => ({
  branchId: branch.id, departmentId: branch.departments.find(row => row.code === department).id,
  warehouseId: branch.warehouses.find(row => row.code === warehouse).id,
});
test("tenant, branch, department and warehouse data isolation", async () => {
  const [admin, buyer, manager, warehouse, other] = await Promise.all(
    ["admin","procurement","manager","warehouse","other-admin"].map(login),
  );
  const branches = ok(await call(admin, "records/scope"));
  const hq = branches.find(branch => branch.name === "Demo Headquarters");
  const regional = branches.find(branch => branch.name === "Regional Office");
  const vendor = ok(await call(admin, "records/vendor?q=Demo%20Packaging"))[0];
  const product = ok(await call(admin, "records/product?q=Packing%20carton"))[0];
  const otherVendor = ok(await call(other, "records/vendor?q=Demo%20Packaging"))[0];
  assert.notEqual(otherVendor.organizationId, vendor.organizationId);
  const make = (target, extra = {}) => ({ ...target, number: "BOUND-" + randomUUID(), partyId: vendor.id,
    lines: [{ productId: product.id, quantity: "1", unitPrice: "1" }], ...extra });
  assert.equal((await call(buyer, "workflow/purchase", make(scope(regional)))).status, 403);
  assert.equal((await call(buyer, "workflow/purchase", make(scope(hq), { partyId: otherVendor.id }))).status, 422);
  const crossDepartment = ok(await call(admin, "workflow/purchase", make(scope(hq,"ALT","ALT"))));
  ok(await call(admin, "workflow/submit", { orderId: crossDepartment.id }));
  assert.equal((await call(manager, "workflow/approve", { orderId: crossDepartment.id })).status, 403);
  assert.equal((await call(warehouse, "workflow/receive", { orderId: crossDepartment.id, number: "INVALID" })).status, 403);
  assert.equal((await call(other, "workflow/submit", { orderId: crossDepartment.id })).status, 404);
  assert.ok(!ok(await call(other, "records/purchase?q=" + crossDepartment.number)).length);
  const users = ok(await call(admin, "access/users"));
  const managed = users.find(row => row.email === "manager@example.test");
  assert.equal((await call(manager, "access/users")).status, 403);
  const grant = ok(await call(admin, "access/grant", { userId: managed.id, role: "MANAGER",
    branchId: regional.id, departmentId: null, warehouseId: null }));
  ok(await call(admin, "access/approval-limit", { grantId: grant.id, limit: "250" }));
  const refreshed = ok(await call(admin, "access/users")).find(row => row.id === managed.id);
  assert.equal(refreshed.grant_user.find(row => row.id === grant.id).approvalLimit_grant[0].amount, "250");
  ok(await call(admin, "access/revoke", { grantId: grant.id }));
});

test("configured tax, bank reconciliation, credit notes and payment reversals", async () => {
  const [admin, buyer, manager, warehouse] = await Promise.all(
    ["other-admin","other-procurement","other-manager","other-warehouse"].map(login),
  );
  const suffix = randomUUID();
  const branch = ok(await call(buyer, "records/scope"))[0];
  const vendor = ok(await call(buyer, "records/vendor?q=Demo%20Packaging"))[0];
  const product = ok(await call(buyer, "records/product?q=Packing%20carton"))[0];
  const prior = ok(await call(admin, "records/summary"))[0];
  ok(await call(admin, "tax-policy", { taxRate: "18", matchTolerance: "0.01" }));
  const createPurchase = async label => {
    const order = ok(await call(buyer, "workflow/purchase", { ...scope(branch), number: label + suffix, partyId: vendor.id,
      lines: [{ productId: product.id, quantity: "1", unitPrice: "10.0100" }] }));
    ok(await call(buyer, "workflow/submit", { orderId: order.id }));
    ok(await call(manager, "workflow/approve", { orderId: order.id }));
    ok(await call(warehouse, "workflow/receive", { orderId: order.id, number: "GR-" + label + suffix }));
    return order;
  };
  const first = await createPurchase("A");
  const purchaseInvoice = { orderId: first.id, number: "BILL-" + suffix, vendorReference: "SUP-" + suffix, total: "11.82" };
  const invoice = ok(await call(admin, "workflow/purchase-invoice", purchaseInvoice));
  assert.equal(invoice.total, "11.8118");
  const second = await createPurchase("B");
  assert.equal((await call(admin, "workflow/purchase-invoice", { ...purchaseInvoice, orderId: second.id, number: "DUP-" + suffix, vendorReference: purchaseInvoice.vendorReference.toLowerCase() })).status, 409);
  const payment = ok(await call(admin, "workflow/payment", { invoiceId: invoice.id, reference: "PAY-" + suffix, amount: "11.8118" }));
  const reversal = { invoiceId: invoice.id, paymentId: payment.id, reference: "REV-" + suffix, reason: "Synthetic reversal verification" };
  const key = randomUUID();
  const reversed = ok(await call(admin, "compensation/reverse-payment", reversal, key));
  assert.equal(reversed.kind, "PAYMENT_REVERSAL");
  assert.equal(ok(await call(admin, "compensation/reverse-payment", reversal, key)).id, reversed.id);
  const repaid = ok(await call(admin, "workflow/payment", { invoiceId: invoice.id, reference: "REPAY-" + suffix, amount: "11.8118" }));
  const date = new Date().toISOString().slice(0,10);
  const bank = ok(await call(admin, "bank-reconciliation", { lines: [
    { bankReference: "BANK-" + suffix, paymentReference: repaid.reference, date, amount: "-11.8118" },
    { bankReference: "UNKNOWN-" + suffix, paymentReference: "UNKNOWN", date, amount: "1" },
  ] }));
  assert.deepEqual(bank.map(row => row.status), ["MATCHED","UNMATCHED"]);
  assert.equal((await call(admin, "compensation/reverse-payment", { ...reversal, paymentId: repaid.id, reference: "REREV-" + suffix })).error.code,
    "PAYMENT_ALREADY_RECONCILED");
  const unpaid = ok(await call(admin, "workflow/purchase-invoice",
    { ...purchaseInvoice, orderId: second.id, number: "BILL2-" + suffix, vendorReference: "SUP2-" + suffix }));
  const credited = ok(await call(admin, "compensation/credit-note",
    { invoiceId: unpaid.id, reference: "CREDIT-" + suffix, reason: "Synthetic credit verification" }));
  assert.equal(credited.kind, "CREDIT_NOTE");
  assert.equal((await call(admin, "workflow/payment", { invoiceId: unpaid.id, reference: "NO-" + suffix, amount: "1" })).status, 422);
  const third = await createPurchase("C");
  const voidable = ok(await call(admin, "workflow/purchase-invoice", {
    ...purchaseInvoice, orderId: third.id, number: "VOIDBILL-" + suffix, vendorReference: "VOIDVENDOR-" + suffix,
  }));
  const voided = ok(await call(admin, "compensation/void-invoice", {
    invoiceId: voidable.id, reference: "VOID-" + suffix, reason: "Synthetic same-day void verification",
  }));
  assert.equal(voided.kind, "VOID");
  const summary = ok(await call(admin, "records/summary"))[0];
  assert.ok(summary.postedInvoices > 0);
  assert.equal(summary.accountsPayableAgeing["0–30"], prior.accountsPayableAgeing["0–30"]);
  assert.ok(Object.hasOwn(summary,"inventoryTurnover30Days"));
});

test("vendor webhook rejects invalid, stale and conflicting events and deduplicates exact replays", async () => {
  const admin = await login("admin");
  const vendor = ok(await call(admin, "records/vendor?q=Demo%20Packaging"))[0];
  const key = process.env.VENDOR_WEBHOOK_SECRET;
  assert.ok(key);
  const event = { organizationId: vendor.organizationId, vendorId: vendor.id, eventId: randomUUID(), acceptingOrders: true };
  async function webhook(value, seconds, secret = key) {
    const body = JSON.stringify(value);
    const signature = createHmac("sha256", secret).update(seconds + "." + body).digest("hex");
    return fetch(base + "/webhooks/vendor", { method: "POST", headers: {
      "content-type": "application/json", "x-vendor-timestamp": seconds, "x-vendor-signature": signature,
    }, body });
  }
  const now = String(Math.floor(Date.now()/1000));
  assert.equal((await webhook(event, now, "invalid")).status, 403);
  assert.equal((await webhook(event, String(Number(now)-360))).status, 403);
  assert.equal((await webhook(event, now)).status, 202);
  assert.equal((await webhook(event, now)).status, 200);
  assert.equal((await webhook({ ...event, acceptingOrders: false }, now)).status, 409);
});
