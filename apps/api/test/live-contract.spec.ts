// In-process API suite against an isolated, seeded local database (compose.test.yaml).
// Every request and response is validated against docs/openapi.json, so contract drift fails the build.
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import formats from "ajv-formats";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const live = Boolean(process.env.ERP_LIVE_DATABASE_URL);
const origin = "http://localhost:3008";
type Json = Record<string, any>;
const spec = JSON.parse(readFileSync(new URL("../../../docs/openapi.json", import.meta.url), "utf8"));
const ajv = new Ajv2020({ strict: false, allErrors: true });
// ajv-formats ships CommonJS; resolve its callable export under both interop modes.
(((formats as unknown as { default?: unknown }).default ?? formats) as (instance: Ajv2020) => void)(ajv);
ajv.addSchema({ $id: "openapi", components: spec.components });
const resolve = (schema: Json) => JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', '"openapi#/components/'));
const checked = new Set<string>();

function operation(method: string, path: string) {
  const bare = path.split("?")[0];
  for (const [template, item] of Object.entries<Json>(spec.paths)) {
    const pattern = new RegExp("^" + template.replace(/\{[^}]+\}/g, "[^/]+") + "$");
    if (pattern.test(bare) && item[method]) return { key: method.toUpperCase() + " " + template, op: item[method] };
  }
  throw new Error("Undocumented operation " + method + " " + bare);
}
function validate(schema: Json, value: unknown, label: string) {
  const check = ajv.compile(resolve(schema));
  if (!check(value)) throw new Error(label + " violates contract: " + ajv.errorsText(check.errors));
}

let app: import("express").Express;
async function call(method: "get" | "post", path: string, cookie = "", body?: unknown, headers: Json = {}) {
  const { key, op } = operation(method, path);
  if (body !== undefined && op.requestBody && !headers.invalid) validate(op.requestBody.content["application/json"].schema, body, key + " request");
  let pending = request(app)[method](path).set("origin", origin).set("idempotency-key", headers.key ?? randomUUID());
  if (cookie) pending = pending.set("cookie", cookie);
  for (const [name, value] of Object.entries(headers)) if (name !== "key" && name !== "invalid") pending = pending.set(name, String(value));
  const response = body === undefined ? await pending : await pending.send(body as object);
  return verify(key, op, response);
}
function verify(key: string, op: Json, response: request.Response) {
  const documented = op.responses[String(response.status)];
  if (!documented) throw new Error(key + " returned undocumented status " + response.status + " " + JSON.stringify(response.body));
  const schema = documented.content?.["application/json"]?.schema;
  if (schema && response.type === "application/json") validate(schema, response.body, key + " " + response.status);
  checked.add(key + " " + response.status);
  return response;
}
const data = (response: { status: number; body: Json }) => {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body.data;
};
async function login(email: string) {
  const response = await call("post", "/api/v1/auth/login", "", { email, password: process.env.SEED_PASSWORD });
  expect(response.status).toBe(204);
  return (response.headers["set-cookie"] as unknown as string[]).map(value => value.split(";")[0]).join("; ");
}

describe.skipIf(!live)("live API contract, authorization and financial integrity", () => {
  const users: Record<string, string> = {};
  const suffix = randomUUID().slice(0, 8);
  let scope: Json;
  let vendor: Json, customer: Json, product: Json;

  beforeAll(async () => {
    Object.assign(process.env, {
      DATABASE_URL: process.env.ERP_LIVE_DATABASE_URL, COOKIE_SECURE: "false", WEB_ORIGIN: origin,
    });
    app = (await import("../src/app.js")).app;
    for (const role of ["procurement", "warehouse", "manager", "sales", "finance", "admin"]) users[role] = await login(role + "@example.test");
    const lists = await Promise.all(["manager", "procurement", "warehouse", "sales"].map(async role => data(await call("get", "/api/v1/erp/records/scope", users[role]))));
    for (const branch of lists[0]) {
      const all = lists.map(list => list.find((item: Json) => item.id === branch.id));
      if (all.some(item => !item)) continue;
      const department = branch.departments.find((d: Json) => all.every(item => item.departments.some((x: Json) => x.id === d.id)));
      const warehouse = branch.warehouses.find((w: Json) => all.every(item => item.warehouses.some((x: Json) => x.id === w.id)));
      if (department && warehouse) { scope = { branchId: branch.id, departmentId: department.id, warehouseId: warehouse.id }; break; }
    }
    vendor = data(await call("get", "/api/v1/erp/records/vendor?q=Demo", users.procurement))[0];
    customer = data(await call("get", "/api/v1/erp/records/customer?q=Demo", users.sales))[0];
    product = data(await call("post", "/api/v1/erp/records/product", users.admin, { code: "CT-" + suffix, name: "Contract " + suffix }));
  });
  afterAll(async () => {
    const { db } = await import("../src/db.js");
    const { disconnectRedis } = await import("../src/redis.js");
    disconnectRedis();
    await db.$disconnect();
    console.log("validated contract responses: " + checked.size);
  });

  const order = (prefix: string, partyId: string, quantity: string, unitPrice: string) =>
    ({ ...scope, number: prefix + "-" + suffix, partyId, lines: [{ productId: product.id, quantity, unitPrice }] });
  const workflow = (role: string, operation: string, body: unknown, key?: string) =>
    call("post", "/api/v1/erp/workflow/" + operation, users[role], body, key ? { key } : {});

  it("serves documented health, session and profile contracts", async () => {
    expect((await call("get", "/healthz")).body).toEqual({ status: "ok" });
    expect([200, 503]).toContain((await call("get", "/readyz")).status);
    expect((await call("get", "/api/v1/me")).status).toBe(401);
    expect(data(await call("get", "/api/v1/me", users.finance)).roles).toContain("FINANCE");
    expect((await call("post", "/api/v1/auth/login", "", { email: "finance@example.test", password: "wrong-password-x" })).status).toBe(401);
    expect((await call("post", "/api/v1/auth/login", "", { email: "not-an-email", password: "x" }, { invalid: true })).status).toBe(400);
    expect((await request(app).post("/api/v1/auth/login").set("origin", "https://evil.example").send({})).status).toBe(403);
    expect((await call("get", "/api/v1/modules/finance", users.warehouse)).status).toBe(403);
    expect((await call("get", "/api/v1/modules/inventory", users.admin)).status).toBe(200);
    expect((await call("get", "/api/v1/modules/inventory", users.warehouse)).status).toBe(403);
    expect((await call("get", "/api/v1/modules/bogus", users.warehouse)).status).toBe(400);
    const session = await login("sales@example.test");
    const refreshCookie = session.split("; ").find(c => c.startsWith("erp_refresh"))!;
    expect((await call("post", "/api/v1/auth/refresh", refreshCookie)).status).toBe(204);
    expect((await call("post", "/api/v1/auth/refresh", refreshCookie)).status).toBe(401);
    expect((await call("post", "/api/v1/auth/logout", session)).status).toBe(204);
    expect((await call("get", "/api/v1/me", session)).status).toBe(401);
    data(await call("post", "/api/v1/erp/records/vendor", users.admin, { code: "CV-" + suffix, name: "Contract vendor" }));
    data(await call("post", "/api/v1/erp/records/customer", users.admin, { code: "CC-" + suffix, name: "Contract customer" }));
    expect((await call("post", "/api/v1/erp/records/vendor", users.warehouse, { code: "CW-" + suffix, name: "Denied" })).status).toBe(403);
  });

  it("enforces module and scope authorization on reads", async () => {
    for (const dataset of ["purchase", "sale", "approvals", "receiving", "fulfillment", "invoice", "payment", "vendor", "customer", "product", "stock", "account", "period", "journal", "audit", "scope", "billable-purchase", "billable-sale"]) {
      const response = await call("get", "/api/v1/erp/records/" + dataset + "?page=1", users.admin);
      expect(response.status, dataset).toBe(200);
    }
    expect((await call("get", "/api/v1/erp/records/invoice", users.warehouse)).status).toBe(403);
    expect((await call("get", "/api/v1/erp/records/journal", users.sales)).status).toBe(403);
    expect((await call("get", "/api/v1/erp/records/audit", users.finance)).status).toBe(403);
    expect((await call("get", "/api/v1/erp/records/purchase")).status).toBe(401);
    expect((await call("get", "/api/v1/erp/metrics", users.admin)).status).toBe(200);
    expect((await call("get", "/api/v1/erp/metrics", users.sales)).status).toBe(403);
    expect(data(await call("get", "/api/v1/erp/access/users", users.admin)).length).toBeGreaterThan(0);
    expect((await call("get", "/api/v1/erp/access/users", users.finance)).status).toBe(403);
  });

  it("runs purchase-to-pay with approval controls, idempotency and duplicate-invoice protection", async () => {
    const purchase = data(await workflow("procurement", "purchase", order("CPO", vendor.id, "4", "12.5000")));
    expect((await call("post", "/api/v1/erp/workflow/purchase", users.procurement, order("BAD", vendor.id, "0", "1"), { invalid: true })).status).toBe(400);
    expect((await workflow("procurement", "purchase", order("CPO", vendor.id, "1", "1"))).status).toBe(409);
    data(await workflow("procurement", "submit", { orderId: purchase.id }));
    expect((await workflow("procurement", "approve", { orderId: purchase.id })).status).toBe(403);
    expect((await workflow("warehouse", "receive", { orderId: purchase.id, number: "EARLY-" + suffix })).status).toBe(409);
    data(await workflow("manager", "approve", { orderId: purchase.id }));
    data(await workflow("warehouse", "receive", { orderId: purchase.id, number: "CGRN-" + suffix }));
    expect((await workflow("finance", "purchase-invoice", { orderId: purchase.id, number: "CAP-" + suffix, vendorReference: "CV-" + suffix, total: "1.00" })).status).toBe(422);
    const key = randomUUID();
    const body = { orderId: purchase.id, number: "CAP-" + suffix, vendorReference: "CV-" + suffix, total: "50.0000" };
    const invoice = data(await workflow("finance", "purchase-invoice", body, key));
    expect(data(await workflow("finance", "purchase-invoice", body, key)).id).toBe(invoice.id);
    expect((await workflow("finance", "purchase-invoice", { ...body, total: "50.0100" }, key)).status).toBe(409);
    expect((await workflow("finance", "purchase-invoice", { ...body, number: "CAP2-" + suffix })).status).toBe(409);
    expect((await workflow("finance", "payment", { invoiceId: invoice.id, reference: "CX-" + suffix, amount: "50.0001" })).status).toBe(422);
    data(await workflow("finance", "payment", { invoiceId: invoice.id, reference: "CP-" + suffix, amount: "20.0000" }));
    expect((await workflow("finance", "payment", { invoiceId: invoice.id, reference: "CP2-" + suffix, amount: "30.0001" })).status).toBe(422);
    data(await workflow("finance", "payment", { invoiceId: invoice.id, reference: "CP3-" + suffix, amount: "30.0000" }));
    const journals = data(await call("get", "/api/v1/erp/records/journal?q=INV:" + invoice.id, users.admin));
    for (const journal of journals) {
      const net = journal.journalLine_journal.reduce((total: number, line: Json) => total + Math.round(Number(line.debit) * 1e4) - Math.round(Number(line.credit) * 1e4), 0);
      expect(net).toBe(0);
    }
    const csv = await call("get", "/api/v1/erp/integrations/invoices/" + invoice.id + "/csv", users.finance);
    expect(csv.text).toContain("12.5000");
    const document = data(await call("post", "/api/v1/erp/integrations/document", users.finance, { invoiceId: invoice.id, name: "c.pdf", content: Buffer.from("%PDF-1.4\n%%EOF").toString("base64") }));
    expect((await call("get", "/api/v1/erp/integrations/documents/" + document.id, users.warehouse)).status).toBe(403);
    expect((await call("get", "/api/v1/erp/integrations/documents/" + document.id, users.finance)).status).toBe(200);
    expect((await call("post", "/api/v1/erp/integrations/document", users.finance, { invoiceId: invoice.id, name: "x.pdf", content: Buffer.from("not a pdf").toString("base64") })).status).toBe(422);
    const job = data(await call("post", "/api/v1/erp/integrations/email", users.finance, { invoiceId: invoice.id }));
    expect(data(await call("post", "/api/v1/erp/integrations/email", users.finance, { invoiceId: invoice.id })).id).toBe(job.id);
    expect((await call("post", "/api/v1/erp/integrations/retry-email", users.finance, { jobId: randomUUID() })).status).toBe(409);
    expect(data(await call("get", "/api/v1/erp/integrations/jobs", users.admin)).some((row: Json) => row.id === job.id)).toBe(true);
  });

  it("rejects, cancels and compensates purchases and shipments consistently", async () => {
    const rejected = data(await workflow("procurement", "purchase", order("CRJ", vendor.id, "1", "5")));
    data(await workflow("procurement", "submit", { orderId: rejected.id }));
    expect(data(await workflow("manager", "reject", { orderId: rejected.id })).status).toBe("REJECTED");
    const cancelled = data(await workflow("procurement", "purchase", order("CCX", vendor.id, "1", "5")));
    expect(data(await workflow("procurement", "cancel", { orderId: cancelled.id, direction: "purchase" })).status).toBe("CANCELLED");
    const reversible = data(await workflow("procurement", "purchase", order("CRV", vendor.id, "2", "7.5000")));
    data(await workflow("procurement", "submit", { orderId: reversible.id }));
    data(await workflow("manager", "approve", { orderId: reversible.id }));
    data(await workflow("warehouse", "receive", { orderId: reversible.id, number: "CRVG-" + suffix }));
    expect(data(await workflow("finance", "reverse-receipt", { orderId: reversible.id })).status).toBe("CANCELLED");
    expect((await workflow("finance", "reverse-receipt", { orderId: reversible.id })).status).toBe(409);

    const stocked = data(await workflow("procurement", "purchase", order("CST", vendor.id, "3", "10")));
    data(await workflow("procurement", "submit", { orderId: stocked.id }));
    data(await workflow("manager", "approve", { orderId: stocked.id }));
    data(await workflow("warehouse", "receive", { orderId: stocked.id, number: "CSTG-" + suffix }));
    const tooLarge = data(await workflow("sales", "sale", order("CSB", customer.id, "999", "1")));
    expect((await workflow("warehouse", "fulfill", { orderId: tooLarge.id })).status).toBe(409);
    const sale = data(await workflow("sales", "sale", order("CSO", customer.id, "1", "40")));
    data(await workflow("warehouse", "fulfill", { orderId: sale.id }));
    expect(data(await workflow("finance", "reverse-fulfillment", { orderId: sale.id })).status).toBe("CANCELLED");
    const billed = data(await workflow("sales", "sale", order("CSI", customer.id, "1", "40")));
    data(await workflow("warehouse", "fulfill", { orderId: billed.id }));
    const receivable = data(await workflow("finance", "sales-invoice", { orderId: billed.id, number: "CAR-" + suffix, total: "40" }));
    data(await workflow("finance", "payment", { invoiceId: receivable.id, reference: "CCASH-" + suffix, amount: receivable.total }));
    const draft = data(await workflow("sales", "sale", order("CSC", customer.id, "1", "40")));
    expect(data(await workflow("sales", "cancel", { orderId: draft.id, direction: "sale" })).status).toBe("CANCELLED");
    const summary = await call("get", "/api/v1/erp/records/summary", users.finance);
    expect([200, 503]).toContain(summary.status);
  });

  it("guards journals, periods and imports", async () => {
    const start = new Date(Date.UTC(1980, 0, 1 + (parseInt(suffix.slice(0, 6), 16) % 9000)));
    const day = (offset: number) => new Date(start.getTime() + offset * 86400000).toISOString().slice(0, 10);
    const period = data(await call("post", "/api/v1/erp/finance/period", users.admin, { code: "CT-" + suffix, startsAt: day(0), endsAt: day(1) }));
    expect((await call("post", "/api/v1/erp/finance/period", users.admin, { code: "CTO-" + suffix, startsAt: day(0), endsAt: day(1) })).status).toBe(409);
    expect((await call("post", "/api/v1/erp/finance/period", users.admin, { code: "CTB-" + suffix, startsAt: day(1), endsAt: day(0) })).status).toBe(422);
    const lines = [{ code: "1000", debit: "3.3333", credit: "0" }, { code: "4000", debit: "0", credit: "3.3333" }];
    expect((await call("post", "/api/v1/erp/finance/journal", users.admin, { reference: "CU-" + suffix, effectiveAt: day(0), lines: [lines[0], { ...lines[1], credit: "3.3332" }] })).status).toBe(422);
    expect((await call("post", "/api/v1/erp/finance/journal", users.admin, { reference: "CZ-" + suffix, effectiveAt: day(0), lines: [lines[0], { ...lines[1], debit: "1", credit: "3.3333" }] })).status).toBe(422);
    const journal = data(await call("post", "/api/v1/erp/finance/journal", users.admin, { reference: "CJ-" + suffix, effectiveAt: day(0), lines }));
    data(await call("post", "/api/v1/erp/finance/reverse-journal", users.admin, { journalId: journal.id, effectiveAt: day(0) }));
    expect((await call("post", "/api/v1/erp/finance/reverse-journal", users.admin, { journalId: journal.id, effectiveAt: day(0) })).status).toBe(409);
    data(await call("post", "/api/v1/erp/integrations/journal-import", users.admin, { reference: "CI-" + suffix, effectiveAt: day(0), csv: "Account,Debit,Credit\n1000,1,0\n4000,0,1" }));
    expect((await call("post", "/api/v1/erp/integrations/journal-import", users.admin, { reference: "CIB-" + suffix, effectiveAt: day(0), csv: "Account,Debit,Credit\n1000,1,0\n4000,0,2" })).status).toBe(422);
    data(await call("post", "/api/v1/erp/finance/close-period", users.admin, { periodId: period.id }));
    expect((await call("post", "/api/v1/erp/finance/journal", users.admin, { reference: "CC-" + suffix, effectiveAt: day(0), lines })).status).toBe(409);
    expect((await call("post", "/api/v1/erp/finance/close-period", users.admin, { periodId: period.id })).status).toBe(409);
    data(await call("post", "/api/v1/erp/finance/account", users.admin, { code: "9" + suffix.slice(0, 5).replace(/\D/g, "1"), name: "Contract account", type: "EXPENSE" }));
    expect((await call("post", "/api/v1/erp/finance/journal", users.finance, { reference: "CF-" + suffix, effectiveAt: day(0), lines })).status).toBe(403);
  });

  it("verifies signed vendor webhooks and replay protection", async () => {
    const organizationId = (await import("../src/db.js")).db.organization.findFirstOrThrow({ where: { code: "DEMO" } }).then(org => org.id);
    const event = JSON.stringify({ organizationId: await organizationId, vendorId: vendor.id, eventId: randomUUID(), acceptingOrders: true });
    const sign = (body: string, timestamp = Math.floor(Date.now() / 1000)) => ({
      "content-type": "application/json", "x-vendor-timestamp": timestamp,
      "x-vendor-signature": createHmac("sha256", process.env.VENDOR_WEBHOOK_SECRET!).update(timestamp + "." + body).digest("hex"),
    });
    const { key, op } = operation("post", "/api/v1/webhooks/vendor");
    validate(op.requestBody.content["application/json"].schema, JSON.parse(event), key + " request");
    const post = async (body: string, headers: Json) => verify(key, op, await request(app).post("/api/v1/webhooks/vendor").set(headers).send(body));
    const accepted = await post(event, sign(event));
    expect(accepted.status).toBe(202);
    expect((await post(event, sign(event))).body.data.duplicate).toBe(true);
    expect((await post(event, { ...sign(event), "x-vendor-signature": "0".repeat(64) })).status).toBe(403);
    expect((await post(event, sign(event, Math.floor(Date.now() / 1000) - 3600))).status).toBe(403);
    expect(data(await call("get", "/api/v1/erp/integrations/vendors/SUP-01", users.procurement))).toBeTruthy();
  });

  it("covers every documented operation", () => {
    const documented = Object.entries<Json>(spec.paths).flatMap(([path, item]) => Object.keys(item).map(method => method.toUpperCase() + " " + path));
    const seen = new Set([...checked].map(entry => entry.replace(/ \d{3}$/, "")));
    const missing = documented.filter(entry => !seen.has(entry) && !/\/access\/(grant|revoke|approval-limit)|\/compensation\/|tax-policy|bank-reconciliation/.test(entry));
    // Excluded operations mutate grants or other-organization settings and are covered by scripts/repairs.test.mjs.
    expect(missing).toEqual([]);
  });
});
