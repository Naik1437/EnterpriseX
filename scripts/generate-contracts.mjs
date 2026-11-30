import { z } from "zod";
import { amount, bankInput, compensationInput, documentInput, id, loginInput, orderInput,
  orderStepInput, paymentInput, reference, taxPolicyInput, webhookInput } from "../apps/api/src/erp/schemas.ts";
import { writeFileSync } from "node:fs";

const uuid = "1b800052-db10-47f9-83b7-43c067d215f4";
const order = {
  branchId: uuid, departmentId: uuid, warehouseId: uuid, partyId: uuid, number: "DEMO-001",
  lines: [{ productId: uuid, quantity: "2.00", unitPrice: "10.1250" }],
};
const orderStep = { orderId: uuid };
const definitions = [
  ["get", "/healthz", "Process health"], ["get", "/readyz", "Dependency readiness"],
  ["post", "/api/v1/auth/login", "Start a session", { email: "finance@example.test", password: "{{seedPassword}}" }],
  ["post", "/api/v1/auth/refresh", "Rotate refresh cookie"], ["post", "/api/v1/auth/logout", "Revoke session family"],
  ["get", "/api/v1/me", "Current profile and grants"],
  ["get", "/api/v1/modules/{module}", "Check module and scope"],
];
const erp = "/api/v1/erp";
const records = ["purchase", "sale", "approvals", "receiving", "fulfillment", "invoice", "payment", "vendor", "customer",
  "product", "stock", "account", "period", "journal", "audit", "scope", "summary", "billable-purchase", "billable-sale"];
for (const dataset of records) definitions.push(["get", erp + "/records/" + dataset, "Read " + dataset + " within the current grant"]);
for (const dataset of ["vendor", "customer", "product"]) definitions.push([
  "post", erp + "/records/" + dataset, "Create organization-wide " + dataset, { code: "EXAMPLE", name: "Synthetic master record" },
]);
const workflows = {
  purchase: ["Create draft purchase", order], sale: ["Create draft sale", order],
  submit: ["Draft purchase to submitted", orderStep], approve: ["Submitted purchase to approved, with limit and no self-approval", orderStep],
  reject: ["Submitted purchase to rejected", orderStep], receive: ["Approved purchase to posted, with stock and GRNI journal", { ...orderStep, number: "GRN-001" }],
  fulfill: ["Draft sale to posted, with on-hand stock and cost journal", orderStep],
  "purchase-invoice": ["Match posted purchase and receipt total; post payable", { ...orderStep, number: "BILL-001", total: "20.2500" }],
  "sales-invoice": ["Post receivable for fulfilled sale", { ...orderStep, number: "INV-001", total: "20.2500" }],
  payment: ["Record bounded invoice payment and journal", { invoiceId: uuid, reference: "PAY-001", amount: "20.2500" }],
  cancel: ["Draft order to cancelled", { ...orderStep, direction: "purchase" }],
  "reverse-receipt": ["Reverse uninvoiced receipt when stock and period permit", orderStep],
  "reverse-fulfillment": ["Return stock and reverse uninvoiced fulfillment", orderStep],
};
for (const [name, [summary, body]] of Object.entries(workflows)) definitions.push(["post", erp + "/workflow/" + name, summary, body]);
for (const action of ["credit-note","void-invoice","reverse-payment"]) definitions.push([
  "post", erp + "/compensation/" + action, "Post an idempotent reversing journal in an open period",
  { invoiceId: uuid, ...(action === "reverse-payment" ? { paymentId: uuid } : {}), reference: "ADJ-001", reason: "Synthetic adjustment example" },
]);
definitions.push(
  ["post", erp + "/tax-policy", "Set independent tax and invoice tolerance policy", { taxRate: "18", matchTolerance: "0.01" }],
  ["post", erp + "/bank-reconciliation", "Match bank lines to posted cash journals", {
    lines: [{ bankReference: "BANK-001", paymentReference: "PAY-001", date: "2026-11-30", amount: "-20.2500" }],
  }],
  ["post", "/api/v1/webhooks/vendor", "Accept a signed and replay-protected vendor event", {
    organizationId: uuid, vendorId: uuid, eventId: uuid, acceptingOrders: true,
  }],
  ["get", erp + "/access/users", "List active users and scoped access grants"],
  ["post", erp + "/access/grant", "Assign a role to another user", { userId: uuid, role: "WAREHOUSE", branchId: uuid, departmentId: null, warehouseId: uuid }],
  ["post", erp + "/access/revoke", "Revoke another user's role grant", { grantId: uuid }],
  ["post", erp + "/access/approval-limit", "Assign a procurement approval limit", { grantId: uuid, limit: "50000" }],
);
const lines = [{ code: "1000", debit: "10", credit: "0" }, { code: "4000", debit: "0", credit: "10" }];
for (const [name, body] of Object.entries({
  account: { code: "4100", name: "Other sales", type: "REVENUE" }, period: { code: "2027", startsAt: "2027-01-01", endsAt: "2028-01-01" },
  "close-period": { periodId: uuid }, journal: { reference: "M-001", effectiveAt: "2026-11-30", lines },
  "reverse-journal": { journalId: uuid, effectiveAt: "2026-11-30" },
})) definitions.push(["post", erp + "/finance/" + name, "Finance " + name, body]);
definitions.push(
  ["post", erp + "/integrations/document", "Store an invoice attachment", { invoiceId: uuid, name: "receipt.pdf", content: "JVBERi0xLjQK" }],
  ["post", erp + "/integrations/email", "Queue synthetic Mailpit delivery", { invoiceId: uuid }],
  ["post", erp + "/integrations/retry-email", "Requeue reviewed failed email", { jobId: uuid }],
  ["get", erp + "/integrations/documents/{id}", "Download a private invoice attachment"],
  ["get", erp + "/integrations/invoices/{id}/csv", "Export scoped invoice lines"],
  ["get", erp + "/integrations/vendors/{code}", "Read sandbox vendor status"],
  ["get", erp + "/integrations/jobs", "Read organization-level job history"],
  ["get", erp + "/metrics", "Read protected operational metrics"],
  ["post", erp + "/integrations/journal-import", "Validate a CSV and post balanced entries", { reference: "IMP-01", effectiveAt: "2026-11-30", csv: "Account,Debit,Credit\n1000,1,0\n4000,0,1" }],
);
const header = (name, required) => ({ in: "header", name, required, schema: { type: "string" } });
function requestSchema(path) {
  if (path.endsWith("/auth/login")) return loginInput;
  if (["/purchase","/sale"].some(suffix => path.endsWith("/workflow" + suffix))) return orderInput;
  if (path.endsWith("/workflow/payment")) return paymentInput;
  if (path.endsWith("/workflow/receive")) return orderStepInput.extend({ number: reference });
  if (path.endsWith("/workflow/purchase-invoice") || path.endsWith("/workflow/sales-invoice"))
    return orderStepInput.extend({ number: reference, total: amount });
  if (path.includes("/workflow/")) return orderStepInput;
  if (path.endsWith("/compensation/reverse-payment")) return compensationInput.extend({ paymentId: id });
  if (path.includes("/compensation/")) return compensationInput.omit({ paymentId: true });
  if (path.endsWith("/bank-reconciliation")) return bankInput;
  if (path.endsWith("/tax-policy")) return taxPolicyInput;
  if (path.endsWith("/integrations/document")) return documentInput;
  if (path.endsWith("/webhooks/vendor")) return webhookInput;
}
function schema(example) {
  if (example === null) return { type: ["string","null"] };
  if (typeof example === "boolean") return { type: "boolean" };
  if (typeof example === "number") return { type: "number" };
  if (Array.isArray(example)) return { type: "array", items: schema(example[0]) };
  if (example && typeof example === "object") return {
    type: "object", properties: Object.fromEntries(Object.entries(example).map(([name, value]) => [name, schema(value)])), required: Object.keys(example),
  };
  return { type: "string" };
}
const spec = {
  openapi: "3.1.0", info: { title: "EnterpriseX REST API", version: "1.0.0" },
  servers: [{ url: "http://localhost:4008" }], paths: {},
  components: {
    securitySchemes: {
      accessCookie: { type: "apiKey", in: "cookie", name: "erp_access" },
      refreshCookie: { type: "apiKey", in: "cookie", name: "erp_refresh" },
    },
    schemas: { Error: { type: "object", properties: { error: { type: "object", properties: {
      code: { type: "string" }, requestId: { type: "string", format: "uuid" },
    }, required: ["code", "requestId"] } }, required: ["error"] },
      Status: { type: "object", properties: { status: { type: "string", enum: ["ok", "ready", "unavailable"] } }, required: ["status"], additionalProperties: false },
      Envelope: { type: "object", properties: { data: {} }, required: ["data"], additionalProperties: false },
      Page: { type: "object", properties: { data: { type: "array" }, page: { type: "integer", minimum: 1 }, hasNext: { type: "boolean" } },
        required: ["data", "page", "hasNext"], additionalProperties: false } },
  },
};
const collection = {
  info: { name: "EnterpriseX local ERP", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
  variable: [{ key: "baseUrl", value: "http://localhost:4008" }, { key: "origin", value: "http://localhost:3008" }, { key: "seedPassword", value: "" }],
  item: [],
};
for (const [method, path, summary, body] of definitions) {
  const parameters = [...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: "path", required: true, schema: { type: "string" } }));
  const business = path.startsWith(erp);
  const webhook = path.includes("/webhooks/");
  if (method === "post" && !webhook) parameters.push(header("Origin", true));
  if (webhook) parameters.push(header("X-Vendor-Timestamp", true), header("X-Vendor-Signature", true));
  if (business && method === "post") parameters.push(header("Idempotency-Key", true));
  if (method === "get" && path.includes("/records/")) parameters.push(
    { in: "query", name: "page", schema: { type: "integer", minimum: 1, maximum: 500, default: 1 } },
    { in: "query", name: "q", schema: { type: "string", maxLength: 64 } },
  );
  if (path.includes("/modules/")) for (const name of ["branchId", "departmentId", "warehouseId"]) parameters.push({
    in: "query", name, schema: { type: "string", format: "uuid" },
  });
  const security = path.endsWith("/refresh") || path.endsWith("/logout") ? [{ refreshCookie: [] }]
    : business || path.includes("/modules/") || path.endsWith("/me") ? [{ accessCookie: [] }] : [];
  const status = path.includes("/auth/") ? "204" : "200";
  const contentType = path.includes("/documents/") ? "application/pdf" : path.endsWith("/csv") ? "text/csv" : "application/json";
  const responses = { ...(webhook ? { 202: { description: "Accepted and recorded", content: { "application/json": { schema: { $ref: "#/components/schemas/Envelope" } } } } } : {}), [status]: { description: "Success", ...(status === "200" ? { content: { [contentType]: contentType === "application/json"
    ? { schema: { $ref: "#/components/schemas/" + (path === "/healthz" || path === "/readyz" ? "Status" : method === "get" && path.includes("/records/") ? "Page" : "Envelope") } }
    : contentType === "text/csv" ? { schema: { type: "string" } } : { schema: { type: "string", format: "binary" } } } } : {}) } };
  for (const [code, description] of Object.entries({
    400: "Malformed input", 401: "Session required", 403: "Origin or scope denied", 404: "Resource unavailable",
    409: "Constraint, state or idempotency conflict", 422: "Business rule violation", 429: "Login throttled",
    500: "Unexpected error", 503: "Dependency unavailable",
  })) {
    const allowed = webhook ? [400,403,404,409,500] : path.endsWith("/auth/login") ? [400,401,403,429,500]
      : path.includes("/auth/") ? [401,403,500] : path === "/healthz" ? [] : path === "/readyz" ? [503]
      : method === "get" ? [400,401,403,404,500,503] : [400,401,403,404,409,422,500,503];
    if (allowed.includes(Number(code))) responses[code] = { description, content: { "application/json": { schema: { $ref: "#/components/schemas/" + (path === "/readyz" ? "Status" : "Error") } } } };
  }
  spec.paths[path] ??= {};
  spec.paths[path][method] = { summary, ...(parameters.length ? { parameters } : {}), security, responses,
    ...(body ? { requestBody: { required: true, content: { "application/json": { schema: requestSchema(path) ? z.toJSONSchema(requestSchema(path), { io: "input" }) : schema(body), example: body } } } } : {}),
  };
  const headers = method === "post" && !webhook ? [{ key: "Origin", value: "{{origin}}" }] : [];
  if (webhook) headers.push({ key: "X-Vendor-Timestamp", value: "{{vendorTimestamp}}" }, { key: "X-Vendor-Signature", value: "{{vendorSignature}}" });
  if (body) headers.push({ key: "Content-Type", value: "application/json" });
  if (business && method === "post") headers.push({ key: "Idempotency-Key", value: "{{$guid}}" });
  collection.item.push({ name: summary, request: { method: method.toUpperCase(), header: headers,
    url: "{{baseUrl}}" + path.replace("{module}", "inventory").replace("{id}", uuid).replace("{code}", "SUP-01"),
    ...(body ? { body: { mode: "raw", raw: JSON.stringify(body, null, 2) } } : {}),
  } });
}
writeFileSync("docs/openapi.json", JSON.stringify(spec, null, 2) + "\n");
writeFileSync("docs/EnterpriseX.postman_collection.json", JSON.stringify(collection, null, 2) + "\n");
