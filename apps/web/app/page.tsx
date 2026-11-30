"use client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { z } from "zod";
import { ErpPanels } from "./erp-panels";

const labels: Record<string, string> = {
  executive: "Executive overview", finance: "Finance", procurement: "Procurement", vendors: "Vendors",
  inventory: "Inventory", sales: "Sales", approvals: "Approvals", admin: "Administration",
};
const credentials = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) });
const profile = z.object({ data: z.object({
  email: z.string(), modules: z.array(z.string()), roles: z.array(z.string()),
  grants: z.array(z.object({ branchId: z.string().nullable(), departmentId: z.string().nullable(), warehouseId: z.string().nullable(), modules: z.array(z.string()) })),
}) });
let refreshRequest: Promise<Response> | undefined;
async function get(path: string) {
  let response = await fetch(path, { cache: "no-store" });
  if (response.status === 401) {
    refreshRequest ??= fetch("/api/v1/auth/refresh", { method: "POST" }).finally(() => { refreshRequest = undefined; });
    if ((await refreshRequest).ok) response = await fetch(path, { cache: "no-store" });
  }
  return response;
}
export default function Page() {
  const [client] = useState(() => new QueryClient());
  return <QueryClientProvider client={client}><Workspace /></QueryClientProvider>;
}
function Workspace() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState("");
  const [selectedScope, setSelectedScope] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const me = useQuery({
    queryKey: ["me"], retry: false, queryFn: async () => {
      const response = await get("/api/v1/me");
      if (response.status === 401) return null;
      if (!response.ok) throw new Error("Workspace unavailable.");
      return profile.parse(await response.json()).data;
    },
  });
  const module = me.data?.modules.includes(selected) ? selected : me.data?.modules[0];
  const scopes = me.data?.grants.filter(grant => module && grant.modules.includes(module)) ?? [];
  const activeScope = scopes[selectedScope] ?? scopes[0];
  const report = useQuery({
    queryKey: ["module", me.data?.email, module, activeScope], enabled: Boolean(module && activeScope), retry: false,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (activeScope?.branchId) params.set("branchId", activeScope.branchId);
      if (activeScope?.departmentId) params.set("departmentId", activeScope.departmentId);
      if (activeScope?.warehouseId) params.set("warehouseId", activeScope.warehouseId);
      const response = await get("/api/v1/modules/" + module + "?" + params);
      if (!response.ok) throw new Error("Module unavailable.");
      return z.object({ data: z.array(z.unknown()) }).parse(await response.json()).data;
    },
  });
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = credentials.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    if (!input.success) { setFeedback("Enter a valid email and password."); return; }
    setFeedback(""); setBusy(true);
    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input.data),
      });
      if (!response.ok) { setFeedback(response.status === 401 ? "Email or password is incorrect." : "Sign-in is unavailable."); return; }
      await me.refetch();
    } catch { setFeedback("Sign-in is unavailable."); } finally { setBusy(false); }
  }
  async function logout() {
    setFeedback("");
    try {
      const response = await fetch("/api/v1/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error();
      queryClient.removeQueries({ queryKey: ["module"] });
      queryClient.removeQueries({ queryKey: ["erp"] });
      queryClient.setQueryData(["me"], null);
      setSelected(""); setSelectedScope(0);
    } catch { setFeedback("Sign-out failed. Try again."); }
  }
  if (me.isPending) return <p role="status" className="p-8">Loading workspace...</p>;
  if (me.isError) return <main className="p-8"><p role="alert">Workspace unavailable.</p><button onClick={() => me.refetch()}>Retry</button></main>;
  if (!me.data) return <main className="grid min-h-screen place-items-center p-6">
    <section className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
      <p className="text-sm font-semibold text-blue-700">EnterpriseX</p><h1 className="mt-2 text-3xl font-semibold">Sign in</h1>
      <form onSubmit={login} className="mt-6 grid gap-4">
        <label>Email<input className="mt-1 w-full rounded-lg border border-slate-300 p-2" name="email" type="email" required autoComplete="username"/></label>
        <label>Password<input className="mt-1 w-full rounded-lg border border-slate-300 p-2" name="password" type="password" required autoComplete="current-password"/></label>
        {feedback && <p role="alert" className="text-red-700">{feedback}</p>}
        <button disabled={busy} className="rounded-lg bg-blue-700 p-3 font-semibold text-white disabled:opacity-60">{busy ? "Signing in..." : "Sign in"}</button>
      </form>
    </section>
  </main>;
  return <div className="min-h-screen md:grid md:grid-cols-[16rem_1fr]">
    <aside className="bg-slate-950 p-6 text-white">
      <p className="mb-5 text-xl font-semibold">EnterpriseX</p>
      <nav aria-label="ERP modules" className="flex flex-wrap gap-2 md:grid">
        {me.data.modules.map(item => <button key={item} aria-current={item === module ? "page" : undefined}
          className={item === module ? "rounded-lg bg-blue-700 p-2 text-left" : "rounded-lg p-2 text-left hover:bg-slate-800"}
          onClick={() => { setSelected(item); setSelectedScope(0); }}>{labels[item] ?? item}</button>)}
      </nav>
    </aside>
    <main className="p-6 md:p-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{me.data.email}</p>
        <button className="rounded-lg border border-slate-300 bg-white px-4 py-2" onClick={logout}>Sign out</button>
      </header>
      {feedback && <p role="alert">{feedback}</p>}
      <h1 className="mb-4 text-3xl font-semibold">{module ? labels[module] ?? module : "Workspace"}</h1>
      {scopes.length > 1 && <label>Access scope <select value={selectedScope} onChange={e => setSelectedScope(Number(e.target.value))}>
        {scopes.map((scope, index) => <option key={index} value={index}>{scope.warehouseId ?? scope.departmentId ?? scope.branchId ?? "Organization"}</option>)}
      </select></label>}
      {!module && <p>Your account has no assigned modules.</p>}
      {module && report.isPending && <p role="status">Loading module...</p>}
      {report.isError && <p role="alert">Module unavailable. <button onClick={() => report.refetch()}>Retry</button></p>}
      {module && report.isSuccess && <ErpPanels key={module + selectedScope} module={module} get={get} admin={me.data.roles.includes("ADMIN")}/>}
    </main>
  </div>;
}
