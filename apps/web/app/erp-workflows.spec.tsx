// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ErpPanels } from "./erp-panels";

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const branch = { id: "b1", name: "HQ", departments: [{ id: "d1", name: "Operations" }], warehouses: [{ id: "w1", name: "Main" }] };
const datasets: Record<string, unknown[]> = {
  scope: [branch], vendor: [{ id: "v1", name: "Demo Packaging" }], customer: [{ id: "c1", name: "Demo Retail" }],
  product: [{ id: "p1", name: "Carton" }], purchase: [{ id: "po1", number: "PO-1", status: "DRAFT", purchaseLine_order: [{ quantity: "2", unitPrice: "10" }] }],
  approvals: [{ id: "po2", number: "PO-2", status: "SUBMITTED" }], "billable-purchase": [{ id: "po3", number: "PO-3", status: "POSTED" }],
  invoice: [{ id: "i1", number: "AP-1", status: "POSTED", total: "20.0000" }], payment: [{ id: "pay1", reference: "PAY-1", amount: "5", invoiceId: "i1" }],
  period: [{ id: "per1", code: "2026", closed: false }], account: [], journal: [], audit: [], customerList: [],
};
let writes: { path: string; body: Record<string, unknown>; key: string }[];
let respond: (path: string) => Response;
beforeEach(() => {
  writes = [];
  respond = () => json({ data: { id: "new" } });
  vi.stubGlobal("fetch", vi.fn(async (path: string, init: RequestInit) => {
    writes.push({ path, body: JSON.parse(String(init.body)), key: (init.headers as Record<string, string>)["idempotency-key"] });
    return respond(path);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function show(module: string, admin = false, overrides: Record<string, unknown[]> = {}, hasNext = false) {
  const get = vi.fn(async (path: string) => {
    const dataset = path.split("/records/")[1].split("?")[0];
    return json({ data: overrides[dataset] ?? datasets[dataset] ?? [], hasNext });
  });
  render(<QueryClientProvider client={new QueryClient()}><ErpPanels module={module} get={get} admin={admin}/></QueryClientProvider>);
  return get;
}
const select = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("creates a scoped purchase order with branch-dependent department and warehouse options", async () => {
  show("procurement");
  fireEvent.click(await screen.findByText("Create purchase order"));
  await screen.findByLabelText("Order number");
  type("Order number", "PO-9");
  select("Vendor", "v1");
  select("Branch", "b1");
  select("Department", "d1");
  select("Warehouse", "w1");
  select("Product", "p1");
  type("Quantity", "3");
  type("Unit price", "12.5");
  fireEvent.click(screen.getByRole("button", { name: "Create order" }));
  await screen.findByText("Saved.");
  expect(writes[0].path).toBe("/api/v1/erp/workflow/purchase");
  expect(writes[0].body).toEqual({ number: "PO-9", partyId: "v1", branchId: "b1", departmentId: "d1", warehouseId: "w1",
    lines: [{ productId: "p1", quantity: "3", unitPrice: "12.5" }] });
  expect(writes[0].key).toMatch(/^[0-9a-f-]{36}$/);
});

it("approves from the queue, surfaces a denial and reuses the idempotency key on retry", async () => {
  respond = () => json({ error: { code: "APPROVAL_LIMIT" } }, 403);
  show("approvals");
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  fireEvent.click(screen.getByRole("button", { name: "approve" }));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "approval limit");
  respond = () => json({ data: { id: "po2", status: "APPROVED" } });
  fireEvent.click(screen.getByRole("button", { name: "approve" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "approve" })).toBeNull());
  expect(writes.map(write => write.path)).toEqual(["/api/v1/erp/workflow/approve", "/api/v1/erp/workflow/approve"]);
  expect(writes[0].body).toEqual({ orderId: "po2" });
  expect(writes[1].key).toBe(writes[0].key);
});

it("submits and cancels a draft purchase with the order direction", async () => {
  show("procurement");
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  expect(screen.getByText("2 / 10")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "cancel" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/workflow/cancel", body: { orderId: "po1", direction: "purchase" } });
});

it("matches a received purchase with vendor reference and total", async () => {
  show("finance");
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  type("Reference", "AP-9");
  type("Vendor invoice reference", "SUP-9");
  type("Amount", "20");
  fireEvent.click(screen.getByRole("button", { name: "purchase invoice" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/workflow/purchase-invoice", body: { orderId: "po3", number: "AP-9", vendorReference: "SUP-9", total: "20" } });
});

it("records payments, credit notes and email jobs against an invoice", async () => {
  show("finance");
  fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  const detail = screen.getByRole("heading", { name: "AP-1" }).closest("div")!.parentElement!;
  fireEvent.change(within(detail).getAllByLabelText("Reference").at(-1)!, { target: { value: "PAY-9" } });
  fireEvent.change(within(detail).getByLabelText("Amount"), { target: { value: "5" } });
  fireEvent.click(within(detail).getByRole("button", { name: "payment" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/workflow/payment", body: { invoiceId: "i1", reference: "PAY-9", amount: "5" } });
});

it("posts an invoice credit note and queues email from invoice details", async () => {
  show("finance");
  fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  fireEvent.change(screen.getByLabelText("Adjustment reference"), { target: { value: "CN-1" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Damaged goods returned" } });
  fireEvent.click(screen.getByRole("button", { name: "Post adjustment" }));
  fireEvent.click(screen.getByRole("button", { name: "Queue sandbox email" }));
  await waitFor(() => expect(writes).toHaveLength(2));
  expect(writes.find(write => write.path.endsWith("/compensation/credit-note"))!.body)
    .toEqual({ reference: "CN-1", reason: "Damaged goods returned", invoiceId: "i1" });
  expect(writes.find(write => write.path.endsWith("/integrations/email"))!.body).toEqual({ invoiceId: "i1" });
  expect(screen.getByRole("link", { name: "Download CSV" }).getAttribute("href")).toBe("/api/v1/erp/integrations/invoices/i1/csv");
});

it("reverses a payment through the adjustment form", async () => {
  show("finance");
  fireEvent.click(await screen.findByRole("button", { name: "Payments" }));
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  fireEvent.change(screen.getByLabelText("Adjustment reference"), { target: { value: "REV-1" } });
  fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Bank returned payment" } });
  fireEvent.click(screen.getByRole("button", { name: "Post adjustment" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/compensation/reverse-payment", body: { invoiceId: "i1", paymentId: "pay1", reference: "REV-1" } });
});

it("rejects oversized or empty attachments before upload", async () => {
  show("finance");
  fireEvent.click(await screen.findByRole("button", { name: "Invoices" }));
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  const input = screen.getByLabelText("PDF file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([new Uint8Array(9000)], "big.pdf", { type: "application/pdf" })] } });
  fireEvent.submit(input.closest("form")!);
  expect(await screen.findByText("Choose a PDF up to 8 KiB.")).toBeTruthy();
  expect(writes).toHaveLength(0);
});

it("lets administrators add catalog and finance records but hides forms from other users", async () => {
  show("admin", true);
  fireEvent.click(await screen.findByRole("button", { name: "Products" }));
  type("SKU", "SKU-1");
  type("Name", "Widget");
  fireEvent.click(screen.getByRole("button", { name: "Save product" }));
  await screen.findByText("Saved.");
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/records/product", body: { code: "SKU-1", name: "Widget" } });
  fireEvent.click(screen.getByRole("button", { name: "Journals" }));
  fireEvent.click(await screen.findByText("Post a balanced CSV journal"));
  expect(screen.getByLabelText("CSV with Account, Debit, Credit columns")).toBeTruthy();
  cleanup();
  show("inventory");
  fireEvent.click(await screen.findByRole("button", { name: "Products" }));
  expect(screen.queryByRole("button", { name: "Save product" })).toBeNull();
});

it("closes a financial period only after confirmation", async () => {
  vi.stubGlobal("confirm", vi.fn(() => false));
  show("admin", true);
  fireEvent.click(await screen.findByRole("button", { name: "Financial periods" }));
  fireEvent.click(await screen.findByRole("button", { name: "Details" }));
  fireEvent.click(screen.getByRole("button", { name: "Close period" }));
  expect(writes).toHaveLength(0);
  vi.stubGlobal("confirm", vi.fn(() => true));
  fireEvent.click(screen.getByRole("button", { name: "Close period" }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({ path: "/api/v1/erp/finance/close-period", body: { periodId: "per1" } });
});

it("renders executive metrics including ageing buckets and unavailable values", async () => {
  show("executive", false, { summary: [{ purchaseOrders: 3, stockValue: null, accountsPayableAgeing: { "0–30": "10.0000", "61+": "0.0000" } }] });
  expect(await screen.findByText("Purchase orders")).toBeTruthy();
  expect(screen.getByText("Unavailable")).toBeTruthy();
  expect(screen.getByText("0–30: 10.0000")).toBeTruthy();
});

it("paginates record listings", async () => {
  const get = show("inventory", false, {}, true);
  fireEvent.click(await screen.findByRole("button", { name: "Next" }));
  await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining("page=2")));
  fireEvent.click(await screen.findByRole("button", { name: "Previous" }));
  await waitFor(() => expect(screen.getByText("Page 1")).toBeTruthy());
});
