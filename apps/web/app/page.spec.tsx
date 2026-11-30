// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Page from "./page";

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const profile = { data: { email: "finance@example.test", roles: ["FINANCE"], modules: ["finance", "executive"],
  grants: [{ branchId: null, departmentId: null, warehouseId: null, modules: ["finance", "executive"] }] } };
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function server(routes: Record<string, () => Response>) {
  const fetch = vi.fn(async (path: string) => {
    const match = Object.keys(routes).find(route => path.startsWith(route));
    return match ? routes[match]() : json({ data: [], hasNext: false });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it("validates credentials, signs in, shows permitted modules and signs out", async () => {
  let signedIn = false;
  const fetch = server({
    "/api/v1/me": () => signedIn ? json(profile) : json({}, 401),
    "/api/v1/auth/refresh": () => json({}, 401),
    "/api/v1/auth/login": () => { signedIn = true; return json({}, 204); },
    "/api/v1/auth/logout": () => { signedIn = false; return json({}, 204); },
    "/api/v1/modules/": () => json({ data: [] }),
  });
  render(<Page/>);
  const email = await screen.findByLabelText("Email");
  fireEvent.change(email, { target: { value: "bad" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "secret" } });
  fireEvent.submit(email.closest("form")!);
  expect(await screen.findByRole("alert")).toHaveProperty("textContent", "Enter a valid email and password.");
  fireEvent.change(email, { target: { value: "finance@example.test" } });
  fireEvent.submit(email.closest("form")!);
  const nav = await screen.findByRole("navigation", { name: "ERP modules" });
  expect(nav.textContent).toContain("Finance");
  expect(nav.textContent).not.toContain("Inventory");
  fireEvent.click(screen.getByRole("button", { name: "Executive overview" }));
  await screen.findByRole("heading", { name: "Executive overview" });
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByRole("heading", { name: "Sign in" });
  expect(fetch).toHaveBeenCalledWith("/api/v1/auth/logout", { method: "POST" });
});

it("reports wrong credentials and unavailable sign-in safely", async () => {
  let status = 401;
  server({ "/api/v1/me": () => json({}, 401), "/api/v1/auth/refresh": () => json({}, 401), "/api/v1/auth/login": () => json({}, status) });
  render(<Page/>);
  const email = await screen.findByLabelText("Email");
  fireEvent.change(email, { target: { value: "finance@example.test" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong" } });
  fireEvent.submit(email.closest("form")!);
  expect(await screen.findByText("Email or password is incorrect.")).toBeTruthy();
  status = 503;
  fireEvent.submit(email.closest("form")!);
  expect(await screen.findByText("Sign-in is unavailable.")).toBeTruthy();
});

it("refreshes an expired session once and shows a retry when the workspace fails", async () => {
  let refreshed = false;
  const fetch = server({
    "/api/v1/me": () => refreshed ? json({}, 500) : json({}, 401),
    "/api/v1/auth/refresh": () => { refreshed = true; return json({}, 204); },
  });
  render(<Page/>);
  expect(await screen.findByText("Workspace unavailable.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  await waitFor(() => expect(fetch.mock.calls.filter(([path]) => path === "/api/v1/auth/refresh")).toHaveLength(1));
});
