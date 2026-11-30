// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ErpPanels } from "./erp-panels";

afterEach(cleanup);
function show(module: string, result: Response) {
  const get = vi.fn().mockResolvedValue(result);
  render(<QueryClientProvider client={new QueryClient()}>
    <ErpPanels module={module} get={get} admin={false}/>
  </QueryClientProvider>);
  return get;
}

it("renders inventory and uses the filter to request real records", async () => {
  const get = show("inventory", { ok: true, json: async () => ({ data: [], hasNext: false }) } as Response);
  await screen.findByText("No records match this view.");
  expect(screen.queryByRole("button", { name: /add product/i })).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Filter records" }), { target: { value: "ABC" } });
  await vi.waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining("q=ABC")));
});
it("displays retry after a failed report", async () => {
  show("executive", { ok: false } as Response);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
});
