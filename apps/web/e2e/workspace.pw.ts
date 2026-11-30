import { expect, test } from "@playwright/test";

test("warehouse login exposes only its real inventory routes", async ({ page }) => {
  test.skip(!process.env.SEED_PASSWORD, "Requires the synthetic seed password");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:3008");
  await page.getByLabel("Email").fill("warehouse@example.test");
  await page.getByLabel("Password").fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  const nav = page.getByRole("navigation", { name: "ERP modules" });
  await expect(nav.getByRole("button", { name: "Inventory" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Finance" })).toHaveCount(0);
  await page.getByRole("button", { name: "Products" }).click();
  await page.getByLabel("Filter records").fill("Packing carton");
  await expect(page.getByText("Packing carton", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
});

test("a manager sees the labeled approval queue and scoped records", async ({ page }) => {
  test.skip(!process.env.SEED_PASSWORD, "Requires the synthetic seed password");
  await page.goto("http://localhost:3008");
  await page.getByLabel("Email").fill("manager@example.test");
  await page.getByLabel("Password").fill(process.env.SEED_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  const navigation = page.getByRole("navigation", { name: "ERP modules" });
  await navigation.getByRole("button", { name: "Approvals", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pending approvals" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pending approvals" })).toBeVisible();
  await expect(page.getByLabel("Filter records")).toBeVisible();
});
