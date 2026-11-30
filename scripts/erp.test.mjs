import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const host = "http://localhost:3008";
const base = "http://localhost:4008/api/v1";
async function login(role) {
  const response = await fetch(base + "/auth/login", {
    method: "POST", headers: { origin: host, "content-type": "application/json" },
    body: JSON.stringify({ email: role + "@example.test", password: process.env.SEED_PASSWORD }),
  });
  assert.equal(response.status, 204, role);
  return response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
}
async function request(cookie, path, body, key = randomUUID()) {
  const response = await fetch(base + "/erp/" + path, {
    method: body ? "POST" : "GET",
    headers: { cookie, origin: host, "content-type": "application/json", "idempotency-key": key },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, ...await response.json() };
}
function accepted(result) {
  assert.equal(result.status, 200, JSON.stringify(result));
  return result.data;
}

test("purchase-to-pay and order-to-cash post real accounting and moving-average stock", async () => {
  assert.ok(process.env.SEED_PASSWORD);
  const [procurement, warehouse, manager, sales, finance, admin] = await Promise.all(
    ["procurement", "warehouse", "manager", "sales", "finance", "admin"].map(login),
  );
  const suffix = randomUUID().slice(0, 12);
  const write = (token, operation, body, key) => request(token, "workflow/" + operation, body, key);
  const list = async (token, dataset, q = "") => accepted(await request(token, "records/" + dataset + "?q=" + encodeURIComponent(q)));
  const branch = (await list(procurement, "scope"))[0];
  const vendor = (await list(procurement, "vendor", "Demo Packaging"))[0];
  const customer = (await list(sales, "customer", "Demo Retail"))[0];
  const product = accepted(await request(admin, "records/product", { code: "SKU-" + suffix, name: "Workflow " + suffix }));
  const scope = { branchId: branch.id, departmentId: branch.departments.find(group => group.code === "OPS").id, warehouseId: branch.warehouses.find(group => group.code === "OPS").id };
  const order = (number, partyId, units, unitPrice) => ({
    ...scope, number: number + "-" + suffix, partyId, lines: [{ productId: product.id, quantity: units, unitPrice }],
  });
  const purchase = accepted(await write(procurement, "purchase", order("PO", vendor.id, "6", "10.1250")));
  const self = accepted(await write(admin, "purchase", order("SELF", vendor.id, "1", "10")));
  accepted(await write(admin, "submit", { orderId: self.id }));
  assert.equal((await write(admin, "approve", { orderId: self.id })).error.code, "SELF_APPROVAL");
  const high = accepted(await write(procurement, "purchase", order("LIMIT", vendor.id, "1", "50001")));
  accepted(await write(procurement, "submit", { orderId: high.id }));
  assert.equal((await write(manager, "approve", { orderId: high.id })).error.code, "APPROVAL_LIMIT");
  const purchaseStep = { orderId: purchase.id };
  accepted(await write(procurement, "submit", purchaseStep));
  assert.equal((await write(procurement, "approve", purchaseStep)).status, 403);
  accepted(await write(manager, "approve", purchaseStep));
  assert.equal((await write(warehouse, "receive", { ...purchaseStep, number: "GRN-" + suffix })).status, 200);
  assert.equal((await write(finance, "purchase-invoice", { ...purchaseStep, number: "AP-" + suffix, total: "60.74" })).status, 422);
  const invoiceInput = { ...purchaseStep, number: "AP-" + suffix, total: "60.7500" };
  const sameKey = randomUUID();
  const [first, replay] = await Promise.all([
    write(finance, "purchase-invoice", invoiceInput, sameKey),
    write(finance, "purchase-invoice", invoiceInput, sameKey),
  ]);
  const payable = accepted(first);
  assert.equal(accepted(replay).id, payable.id);
  assert.equal((await write(finance, "purchase-invoice", { ...invoiceInput, total: "60.76" }, sameKey)).status, 409);
  assert.equal((await write(finance, "purchase-invoice", { ...invoiceInput, number: "OTHER-" + suffix })).status, 409);
  accepted(await write(finance, "payment", { invoiceId: payable.id, reference: "PAYOUT-" + suffix, amount: "60.7500" }));
  assert.equal((await write(finance, "payment", { invoiceId: payable.id, reference: "EXCESS-" + suffix, amount: "1" })).status, 422);

  const sale = accepted(await write(sales, "sale", order("SO", customer.id, "4", "20")));
  const competing = accepted(await write(sales, "sale", order("SO2", customer.id, "4", "20")));
  const results = await Promise.all([sale, competing].map(order => write(warehouse, "fulfill", { orderId: order.id })));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const winner = results.find(result => result.status === 200).data;
  const loser = winner.id === sale.id ? competing : sale;
  assert.equal((await list(sales, "sale", loser.number))[0].status, "DRAFT");
  assert.equal((await list(admin, "journal", "ISSUE:" + loser.id)).length, 0);
  const receivable = accepted(await write(finance, "sales-invoice", { orderId: winner.id, number: "AR-" + suffix, total: "80" }));
  accepted(await write(finance, "payment", { invoiceId: receivable.id, reference: "CASH-" + suffix, amount: "80" }));
  const movements = (await list(warehouse, "stock", "SKU-" + suffix)).filter(row => row.productId === product.id);
  assert.equal(movements.length, 2);
  assert.equal(movements.reduce((total, row) => total + Number(row.quantity), 0), 2);
  // Source keys avoid relying on the position of this fixture within the organization-wide ledger.
  const issue = (await list(admin, "journal", "ISSUE:" + winner.id))[0];
  assert.ok(issue);
  assert.equal(issue.journalLine_journal.find(line => Number(line.debit) > 0).debit, "40.5");
  for (const journal of [issue, ...(await list(admin, "journal", "INV:" + payable.id)), ...(await list(admin, "journal", "INV:" + receivable.id))]) {
    const cents = value => Math.round(Number(value) * 10000);
    assert.equal(journal.journalLine_journal.reduce((total, line) => total + cents(line.debit) - cents(line.credit), 0), 0);
  }
  assert.equal((await request(warehouse, "records/invoice")).status, 403);
  const summary = (await list(finance, "summary"))[0];
  assert.ok(summary.postedInvoices >= 2);
  assert.ok(Number(summary.stockValue) >= 20.25);
  const report = await fetch(base + "/erp/integrations/invoices/" + payable.id + "/csv", { headers: { cookie: finance } });
  assert.equal(report.status, 200);
  assert.match(await report.text(), /10\.1250/);
  const document = accepted(await request(finance, "integrations/document", {
    invoiceId: payable.id, name: "demo.pdf", content: Buffer.from("%PDF-1.4\n%%EOF").toString("base64"),
  }));
  const documentPath = base + "/erp/integrations/documents/" + document.id;
  assert.equal((await fetch(documentPath, { headers: { cookie: warehouse } })).status, 403);
  const download = await fetch(documentPath, { headers: { cookie: finance } });
  assert.equal(download.status, 200);
  assert.equal(await download.text(), "%PDF-1.4\n%%EOF");
  const email = accepted(await request(finance, "integrations/email", { invoiceId: payable.id }));
  const emailReplay = accepted(await request(finance, "integrations/email", { invoiceId: payable.id }));
  assert.equal(emailReplay.id, email.id);
  const waitForJob = async jobId => {
    let job;
    for (let attempt = 0; attempt < 24; attempt++) {
      const jobs = accepted(await request(admin, "integrations/jobs"));
      job = jobs.find(candidate => candidate.id === jobId);
      if (job && ["SUCCEEDED", "FAILED"].includes(job.state)) return job;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.fail("Job did not settle: " + JSON.stringify(job));
  };
  const delivery = await waitForJob(email.id);
  assert.equal(delivery.state, "SUCCEEDED");
  assert.equal(delivery.attempts, 1);
  if (process.env.ERP_TEST_MAIL_FAILURE === "1") {
    const controlMailpit = action => execFileSync("docker", ["compose", action, "mailpit"], { stdio: "ignore" });
    let failedJobId;
    controlMailpit("stop");
    try {
      const queued = accepted(await request(finance, "integrations/email", { invoiceId: receivable.id }));
      failedJobId = queued.id;
      assert.equal((await waitForJob(failedJobId)).state, "FAILED");
    } finally {
      controlMailpit("start");
    }
    assert.equal((await request(warehouse, "integrations/retry-email", { jobId: failedJobId })).status, 403);
    const retry = await request(finance, "integrations/retry-email", { jobId: failedJobId });
    if (retry.status === 409) {
      assert.equal(retry.error.code, "DELIVERY_REQUIRES_REVIEW");
      const unresolved = await waitForJob(failedJobId);
      assert.equal(unresolved.state, "FAILED");
      assert.equal(unresolved.attempts, 1);
      console.log("Ambiguous Mailpit outage remained failed and was not resent");
    } else {
      accepted(retry);
      const recovered = await waitForJob(failedJobId);
      assert.equal(recovered.state, "SUCCEEDED");
      assert.equal(recovered.attempts, 2);
      console.log("Definite Mailpit rejection recovered through one authorized retry");
    }
  }
  assert.equal(accepted(await request(procurement, "integrations/vendors/SUP-01")).sandbox, true);
  const reversalOrder = accepted(await write(sales, "sale", order("REVERSE", customer.id, "1", "20")));
  accepted(await write(warehouse, "fulfill", { orderId: reversalOrder.id }));
  const reversal = accepted(await write(finance, "reverse-fulfillment", { orderId: reversalOrder.id }));
  assert.equal(reversal.status, "CANCELLED");
  assert.equal((await list(admin, "journal", "REV-ISSUE:" + reversalOrder.id)).length, 1);
  assert.equal((await write(finance, "reverse-fulfillment", { orderId: reversalOrder.id })).status, 409);
  console.log(JSON.stringify({ purchase: purchase.number, payable: payable.number, sale: winner.number, receivable: receivable.number, visibleFixtureMovements: movements.length }));
});

test("journal validation, closed periods and controlled reversal", async () => {
  const admin = await login("admin");
  const finance = await login("finance");
  const suffix = randomUUID().slice(0, 12);
  const code = "TEST-" + suffix;
  const start = new Date(Date.UTC(1990, 0, 1 + (parseInt(suffix.slice(0, 6), 16) % 12000)));
  const tomorrow = new Date(start.getTime() + 86400000);
  const date = value => value.toISOString().slice(0, 10);
  const period = accepted(await request(admin, "finance/period", { code, startsAt: date(start), endsAt: date(tomorrow) }));
  const input = { effectiveAt: date(start), reference: suffix, lines: [
    { code: "1000", debit: "12.3456", credit: "0" }, { code: "4000", debit: "0", credit: "12.3456" },
  ] };
  assert.equal((await request(finance, "finance/journal", input)).status, 403);
  assert.equal((await request(admin, "finance/journal", { ...input, lines: [input.lines[0], { ...input.lines[1], credit: "12.3455" }] })).status, 422);
  const journal = accepted(await request(admin, "finance/journal", input));
  const reversal = accepted(await request(admin, "finance/reverse-journal", { journalId: journal.id, effectiveAt: date(start) }));
  assert.equal(reversal.reference, "REV:" + journal.id);
  assert.equal((await request(admin, "finance/reverse-journal", { journalId: journal.id, effectiveAt: date(start) })).status, 409);
  const csv = "Account,Debit,Credit\n1000,1,0\n4000,0,1";
  accepted(await request(admin, "integrations/journal-import", { reference: "IMPORT-" + suffix, effectiveAt: date(start), csv }));
  assert.equal((await request(admin, "integrations/journal-import", { reference: "BAD-" + suffix, effectiveAt: date(start), csv: csv.replace("0,1","0,2") })).status, 422);
  accepted(await request(admin, "finance/close-period", { periodId: period.id }));
  const rejected = await request(admin, "finance/journal", { ...input, reference: "CLOSED-" + suffix });
  assert.equal(rejected.error.code, "PERIOD_UNAVAILABLE");
  const noPartial = accepted(await request(admin, "records/journal?q=CLOSED-" + suffix));
  assert.equal(noPartial.length, 0);
});
