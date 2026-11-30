import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

const password = process.env.SEED_PASSWORD;
async function signIn(page: Page, role: string) {
  await page.goto("http://localhost:3008");
  const signOut = page.getByRole("button", { name: "Sign out" });
  await expect(page.getByRole("button", { name: "Sign in" }).or(signOut)).toBeVisible();
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel("Email").fill(role + "@example.test");
  await page.getByLabel("Password").fill(password!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(signOut).toBeVisible();
}
async function workspace(page: Page, module: string, view: string) {
  await page.getByRole("navigation", { name: "ERP modules" }).getByRole("button", { name: module, exact: true }).click();
  await page.getByRole("navigation", { name: "Module views" }).getByRole("button", { name: view, exact: true }).click();
}
async function record(page: Page, number: string) {
  await page.getByLabel("Filter records").fill(number);
  const row = page.getByRole("listitem").filter({ hasText: number });
  await row.getByRole("button", { name: "Details" }).click();
}
async function newOrder(page: Page, purchase: boolean, number: string) {
  await page.getByText(purchase ? "Create purchase order" : "Create sales order", { exact: true }).click();
  await page.getByLabel("Order number").fill(number);
  await page.getByRole("combobox", { name: purchase ? "Vendor" : "Customer", exact: true }).selectOption({
    label: purchase ? "Demo Packaging Supply" : "Demo Retail",
  });
  await page.getByRole("combobox", { name: "Branch", exact: true }).selectOption({ label: "Demo Headquarters" });
  await page.getByRole("combobox", { name: "Department", exact: true }).selectOption({ label: "Operations" });
  await page.getByRole("combobox", { name: "Warehouse", exact: true }).selectOption({ label: "Main Warehouse" });
  await page.getByRole("combobox", { name: "Product", exact: true }).selectOption({ label: "Packing carton" });
  await page.getByLabel("Quantity", { exact: true }).fill(purchase ? "3" : "1");
  await page.getByLabel("Unit price", { exact: true }).fill(purchase ? "10.125" : "20");
  await page.getByRole("button", { name: "Create order", exact: true }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
}
async function act(page: Page, name: string) {
  const action = page.getByRole("button", { name, exact: true });
  await action.click();
  await expect(action).toHaveCount(0);
}
async function pay(page: Page, invoice: string, payment: string, amount: string) {
  await workspace(page,"Finance","Invoices");
  await record(page, invoice);
  await page.getByLabel("Reference", { exact: true }).fill(payment);
  await page.getByLabel("Amount", { exact: true }).fill(amount);
  await act(page,"payment");
  await workspace(page,"Finance","Payments");
  await page.getByLabel("Filter records").fill(payment);
  await expect(page.getByText(payment,{ exact: true })).toBeVisible();
}

test("browser purchase-to-pay and order-to-cash", async ({ page }) => {
  test.skip(!password, "Requires seeded EnterpriseX synthetic credentials");
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const suffix = randomUUID().slice(0,12);
  await test.step("Purchase to pay", async () => {
    const purchase = "UI-PO-" + suffix;
    await signIn(page,"procurement");
    await workspace(page,"Procurement","Purchase orders");
    await newOrder(page,true,purchase);
    await record(page,purchase);
    await act(page,"submit");
    await signIn(page,"manager");
    await workspace(page,"Approvals","Pending approvals");
    await record(page,purchase);
    await act(page,"approve");
    await signIn(page,"warehouse");
    await workspace(page,"Inventory","Awaiting receipt");
    await record(page,purchase);
    await page.getByLabel("Reference",{ exact: true }).fill("UI-GR-" + suffix);
    await act(page,"receive");
    await signIn(page,"finance");
    await workspace(page,"Finance","Received purchases");
    await record(page,purchase);
    const invoice = "UI-AP-" + suffix;
    await page.getByLabel("Reference",{ exact: true }).fill(invoice);
    await page.getByLabel("Vendor invoice reference").fill("UI-VENDOR-" + suffix);
    await page.getByLabel("Amount",{ exact: true }).fill("30.3750");
    await act(page,"purchase invoice");
    await pay(page,invoice,"UI-PAY-" + suffix,"30.3750");
  });
  await test.step("Order to cash", async () => {
    const sale = "UI-SO-" + suffix;
    await signIn(page,"sales");
    await workspace(page,"Sales","Sales orders");
    await newOrder(page,false,sale);
    await signIn(page,"warehouse");
    await workspace(page,"Inventory","Awaiting fulfillment");
    await record(page,sale);
    await act(page,"fulfill");
    await signIn(page,"finance");
    await workspace(page,"Finance","Fulfilled sales");
    await record(page,sale);
    const invoice = "UI-AR-" + suffix;
    await page.getByLabel("Reference",{ exact: true }).fill(invoice);
    await page.getByLabel("Amount",{ exact: true }).fill("20");
    await act(page,"sales invoice");
    await pay(page,invoice,"UI-CASH-" + suffix,"20");
  });
  console.log("Browser synthetic purchase and sale " + suffix);
});
