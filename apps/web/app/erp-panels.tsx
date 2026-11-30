"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";

type Row = Record<string, unknown>;
type Listing = { data: Row[]; hasNext: boolean };
type Requester = (path: string) => Promise<Response>;
const tables: Record<string, string[]> = {
  procurement: ["purchase", "vendor"], vendors: ["vendor"], inventory: ["receiving", "fulfillment", "stock", "product"],
  sales: ["sale", "customer"], approvals: ["approvals"],
  finance: ["billable-purchase", "billable-sale", "invoice", "payment", "account", "period"],
  executive: ["summary"], admin: ["audit", "product", "vendor", "customer", "journal", "account", "period"],
};
const titles: Record<string, string> = {
  approvals: "Pending approvals", purchase: "Purchase orders", sale: "Sales orders", receiving: "Awaiting receipt", fulfillment: "Awaiting fulfillment",
  "billable-purchase": "Received purchases", "billable-sale": "Fulfilled sales", invoice: "Invoices", stock: "Stock ledger",
  payment: "Payments", vendor: "Vendors", customer: "Customers", product: "Products",
  account: "Chart of accounts", period: "Financial periods", audit: "Audit history", journal: "Journals", summary: "Business metrics",
};
const itemLabel = (row: Row) => String(row.number ?? row.name ?? row.reference ?? row.sourceKey ?? row.code ?? row.id);
const url = "/api/v1/erp";
const asRows = (value: unknown): Row[] => Array.isArray(value) ? value as Row[] : [];
const text = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value) : "";
const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const buttonClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50";

export function ErpPanels({ module, get, admin }: { module: string; get: Requester; admin: boolean }) {
  const datasets = tables[module] ?? [];
  const [active, setActive] = useState(datasets[0]);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Row>();
  const query = useQuery({
    queryKey: ["erp", active, page, filter], retry: false,
    queryFn: async () => {
      const response = await get(url + "/records/" + active + "?" + new URLSearchParams({ page: String(page), q: filter }));
      if (!response.ok) throw new Error("This view could not be loaded.");
      return await response.json() as Listing;
    },
  });
  const reset = () => { setSelected(undefined); setPage(1); };
  const rows = query.data?.data ?? [];
  return <div className="grid gap-5">
    <nav aria-label="Module views" className="flex flex-wrap gap-2">{datasets.map(dataset =>
      <button key={dataset} className={buttonClass} aria-pressed={active === dataset}
        onClick={() => { setActive(dataset); setFilter(""); reset(); }}>{titles[dataset]}</button>
    )}</nav>
    {["purchase", "sale"].includes(active) && <OrderForm key={active} direction={active} get={get}/>}
    {admin && ["vendor", "customer", "product"].includes(active) && <CatalogForm key={active} dataset={active}/>}
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="text-xl font-semibold">{titles[active]}</h2>
      {active !== "summary" && <label className="mt-3 block max-w-md">Filter records
        <input className={inputClass} value={filter} onChange={event => { setFilter(event.target.value); reset(); }}/>
      </label>}
      {query.isPending && <p role="status" className="mt-4">Loading records...</p>}
      {query.isError && <div role="alert" className="mt-4"><p>{query.error.message}</p><button className={buttonClass} onClick={() => query.refetch()}>Retry</button></div>}
      {query.isSuccess && !rows.length && <p className="mt-4">No records match this view.</p>}
      {active === "summary" && rows[0] && <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">{Object.entries(rows[0]).map(([key, value]) =>
        <div key={key} className="rounded-lg bg-slate-50 p-4"><dt>{({ purchaseOrders: "Purchase orders", salesOrders: "Sales orders",
          postedInvoices: "Posted invoices", billedTotal: "Billed total", stockValue: "Stock value", inventoryTurnover30Days: "30-day inventory turnover", procurementCycleHours: "Procurement cycle (hours)", salesGross30Days: "30-day gross sales", accountsPayableAgeing: "Payables ageing", accountsReceivableAgeing: "Receivables ageing" } as Record<string, string>)[key] ?? key}</dt>
          <dd className="text-lg font-semibold">{value && typeof value === "object" ? Object.entries(value).map(([bucket, amount]) => <div key={bucket}>{bucket}: {text(amount)}</div>) : text(value) || "Unavailable"}</dd></div>
      )}</dl>}
      {active !== "summary" && !!rows.length && <ul className="mt-4 divide-y divide-slate-200">{rows.map(row =>
        <li key={text(row.id)} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div><p className="font-medium">{itemLabel(row)}</p>
          <p className="text-sm text-slate-600">{[row.status, row.total, row.amount, row.quantity, row.type, row.action].map(text).filter(Boolean).join(" / ")}</p></div>
          <button className={buttonClass} aria-expanded={selected?.id === row.id} onClick={() => setSelected(selected?.id === row.id ? undefined : row)}>Details</button>
        </li>)}</ul>}
      {admin && ["period", "journal", "account"].includes(active) && <FinanceForm dataset={active}/>}
      {selected && <RecordDetail dataset={active} row={selected} admin={admin} close={() => setSelected(undefined)}/>}
      {active !== "summary" && query.isSuccess && (page > 1 || query.data.hasNext) && <nav aria-label="Pagination" className="mt-4 flex gap-3">
        <button className={buttonClass} disabled={page === 1} onClick={() => { setSelected(undefined); setPage(page - 1); }}>Previous</button>
        <span className="self-center">Page {page}</span>
        <button className={buttonClass} disabled={!query.data.hasNext} onClick={() => { setSelected(undefined); setPage(page + 1); }}>Next</button>
      </nav>}
    </section>
  </div>;
}
function useWrite() {
  const cache = useQueryClient();
  const pendingKey = useRef<{ request: string; key: string }>(undefined);
  return useMutation({
    mutationFn: async ({ path, body }: { path: string; body: Row }) => {
      const payload = JSON.stringify(body);
      const request = path + ":" + payload;
      if (pendingKey.current?.request !== request) pendingKey.current = { request, key: crypto.randomUUID() };
      const response = await fetch(url + path, {
        method: "POST", headers: { "content-type": "application/json", "idempotency-key": pendingKey.current.key },
        body: payload,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error?.code?.replaceAll("_", " ").toLowerCase() ?? "Request failed");
      }
      return await response.json() as { data?: Row };
    },
    onSuccess: () => { pendingKey.current = undefined; return cache.invalidateQueries({ queryKey: ["erp"] }); },
  });
}
function Feedback({ write }: { write: ReturnType<typeof useWrite> }) {
  return <>{write.isError && <p role="alert" className="text-red-700">{write.error.message}</p>}
    {write.isSuccess && <p role="status" className="text-green-800">Saved.</p>}</>;
}
function CatalogForm({ dataset }: { dataset: string }) {
  const write = useWrite();
  return <form className="grid gap-3 rounded-xl bg-white p-5 sm:grid-cols-2" onSubmit={event => {
    event.preventDefault();
    write.mutate({ path: "/records/" + dataset, body: Object.fromEntries(new FormData(event.currentTarget)) });
  }}>
    <h2 className="font-semibold sm:col-span-2">Add {dataset}</h2>
    <label>{dataset === "product" ? "SKU" : "Code"}<input className={inputClass} name="code" required pattern="[A-Za-z0-9_.-]+" maxLength={64}/></label>
    <label>Name<input className={inputClass} name="name" required maxLength={120}/></label>
    <button className={buttonClass} disabled={write.isPending}>Save {dataset}</button><Feedback write={write}/>
  </form>;
}
function OrderForm({ direction, get }: { direction: string; get: Requester }) {
  const [branchId, setBranch] = useState("");
  const write = useWrite();
  const lists = useQuery({
    queryKey: ["erp", "order-options", direction], retry: false,
    queryFn: async () => Promise.all(["scope", direction === "purchase" ? "vendor" : "customer", "product"].map(async dataset => {
      const response = await get(url + "/records/" + dataset);
      if (!response.ok) throw new Error("Order options could not be loaded.");
      return (await response.json() as Listing).data;
    })),
  });
  const [branches, parties, products] = lists.data ?? [[], [], []];
  const branch = branches.find(row => row.id === branchId);
  const options = (records: Row[]) => records.map(row => <option key={text(row.id)} value={text(row.id)}>{itemLabel(row)}</option>);
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { productId, quantity, unitPrice, ...rest } = Object.fromEntries(new FormData(event.currentTarget));
    write.mutate({ path: "/workflow/" + direction, body: { ...rest, lines: [{ productId, quantity, unitPrice }] } });
  };
  return <details className="rounded-xl border border-slate-200 bg-white p-5">
    <summary className="cursor-pointer font-semibold">Create {direction === "purchase" ? "purchase" : "sales"} order</summary>
    {lists.isPending && <p role="status">Loading order options...</p>}
    {lists.isError && <p role="alert">{lists.error.message}</p>}
    {lists.isSuccess && <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={save}>
      <label>Order number<input className={inputClass} name="number" required maxLength={64} pattern="[A-Za-z0-9_.-]+"/></label>
      <label>{direction === "purchase" ? "Vendor" : "Customer"}<select className={inputClass} name="partyId" required><option value="">Select</option>{options(parties)}</select></label>
      <label>Branch<select className={inputClass} name="branchId" value={branchId} onChange={event => setBranch(event.target.value)} required>
        <option value="">Select</option>{options(branches)}</select></label>
      <label>Department<select key={branchId + "-department"} className={inputClass} name="departmentId" required>
        <option value="">Select</option>{options(asRows(branch?.departments))}</select></label>
      <label>Warehouse<select key={branchId + "-warehouse"} className={inputClass} name="warehouseId" required>
        <option value="">Select</option>{options(asRows(branch?.warehouses))}</select></label>
      <label>Product<select className={inputClass} name="productId" required><option value="">Select</option>{options(products)}</select></label>
      <label>Quantity<input className={inputClass} name="quantity" type="number" step="0.000001" min="0.000001" required/></label>
      <label>Unit price<input className={inputClass} name="unitPrice" type="number" step="0.0001" min="0" required/></label>
      <button className={buttonClass} disabled={write.isPending}>Create order</button><Feedback write={write}/>
    </form>}
  </details>;
}
function RecordDetail({ dataset, row, close, admin }: { dataset: string; row: Row; close: () => void; admin: boolean }) {
  const write = useWrite();
  const operations = useWrite();
  const actions = dataset === "purchase" && row.status === "DRAFT" ? ["submit", "cancel"] :
    dataset === "sale" && row.status === "DRAFT" ? ["cancel"] :
    dataset === "approvals" ? ["approve", "reject"] : dataset === "receiving" ? ["receive"] :
    dataset === "fulfillment" ? ["fulfill"] : dataset === "billable-purchase" ? ["purchase-invoice"] :
    dataset === "billable-sale" ? ["sales-invoice"] : dataset === "invoice" ? ["payment"] : [];
  const needsNumber = actions.some(action => ["receive", "purchase-invoice", "sales-invoice", "payment"].includes(action));
  const needsAmount = actions.some(action => ["purchase-invoice", "sales-invoice", "payment"].includes(action));
  const lines = asRows(row.purchaseLine_order ?? row.salesLine_order ?? row.journalLine_journal);
  return <div className="mt-4 rounded-lg bg-slate-50 p-4">
    <div className="flex justify-between"><h3 className="font-semibold">{itemLabel(row)}</h3><button className={buttonClass} onClick={close}>Close</button></div>
    <dl className="grid grid-cols-2 gap-2 text-sm">{Object.entries(row).filter(([key, value]) => !key.endsWith("Id") && key !== "id" && text(value)).map(([key, value]) =>
      <div key={key}><dt className="text-slate-600">{key}</dt><dd>{text(value)}</dd></div>)}</dl>
    {["invoice", "payment"].includes(dataset) && <FinancialAdjustment dataset={dataset} row={row}/> }
    {dataset === "invoice" && <DocumentUpload invoiceId={text(row.id)}/> }
    {dataset === "invoice" && <div className="my-4 flex flex-wrap gap-2">
      <a className={buttonClass} href={url + "/integrations/invoices/" + row.id + "/csv"}>Download CSV</a>
      <button className={buttonClass} disabled={operations.isPending} onClick={() => operations.mutate({
        path: "/integrations/email", body: { invoiceId: row.id },
      })}>Queue sandbox email</button><Feedback write={operations}/>
    </div>}
    {dataset === "period" && admin && !row.closed && <button className={buttonClass} disabled={operations.isPending}
      onClick={() => { if (window.confirm("Close this period permanently?")) operations.mutate({
        path: "/finance/close-period", body: { periodId: row.id },
      }, { onSuccess: close }); }}>Close period</button>}
    {lines.length > 0 && <ul className="mt-3">{lines.map((line, index) => <li key={index}>{text(line.quantity || line.debit)} / {text(line.unitPrice || line.credit)}</li>)}</ul>}
    {!!actions.length && <form className="mt-4 grid gap-3" onSubmit={event => {
      event.preventDefault();
      const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
      if (!action) return;
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      const body = action === "payment" ? { ...fields, invoiceId: row.id } :
        { ...fields, orderId: row.id, ...(action === "cancel" ? { direction: dataset } : {}) };
      write.mutate({ path: "/workflow/" + action, body }, { onSuccess: close });
    }}>
      {needsNumber && <label>Reference<input className={inputClass} name={dataset === "invoice" ? "reference" : "number"} required maxLength={64} pattern="[A-Za-z0-9_.-]+"/></label>}
      {dataset === "billable-purchase" && <label>Vendor invoice reference<input className={inputClass} name="vendorReference" required maxLength={64} pattern="[A-Za-z0-9_.-]+"/></label>}
      {needsAmount && <label>Amount<input className={inputClass} name={dataset === "invoice" ? "amount" : "total"} required type="number" min="0.0001" step="0.0001"/></label>}
      <div className="flex gap-2">{actions.map(action => <button className={buttonClass} disabled={write.isPending} key={action} value={action}>{action.replaceAll("-", " ")}</button>)}</div>
      <Feedback write={write}/>
    </form>}
  </div>;
}

function FinanceForm({ dataset }: { dataset: string }) {
  const write = useWrite();
  return <details className="my-4 rounded-lg border border-slate-200 p-4">
    <summary className="cursor-pointer font-semibold">{dataset === "journal" ? "Post a balanced CSV journal" : "Add " + dataset}</summary>
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={event => {
      event.preventDefault();
      const body = Object.fromEntries(new FormData(event.currentTarget));
      write.mutate({ path: dataset === "journal" ? "/integrations/journal-import" : "/finance/" + dataset, body });
    }}>
      <label>{dataset === "journal" ? "Reference" : "Code"}<input className={inputClass} name={dataset === "journal" ? "reference" : "code"}
        required maxLength={64} pattern="[A-Za-z0-9_.-]+"/></label>
      {dataset === "account" && <>
        <label>Name<input className={inputClass} name="name" required maxLength={100}/></label>
        <label>Account type<select className={inputClass} name="type">{["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"].map(type =>
          <option key={type}>{type}</option>)}</select></label>
      </>}
      {dataset === "period" && <>
        <label>Starts on<input className={inputClass} name="startsAt" required type="date"/></label>
        <label>Ends before<input className={inputClass} name="endsAt" required type="date"/></label>
      </>}
      {dataset === "journal" && <>
        <label>Posting date<input className={inputClass} name="effectiveAt" required type="date"/></label>
        <label className="sm:col-span-2">CSV with Account, Debit, Credit columns
          <textarea className={inputClass} name="csv" rows={4} required maxLength={12000}/>
        </label>
      </>}
      <button className={buttonClass} disabled={write.isPending}>Save</button><Feedback write={write}/>
    </form>
  </details>;
}

function FinancialAdjustment({ dataset, row }: { dataset: string; row: Row }) {
  const write = useWrite();
  return <details className="my-3 rounded-lg border p-3">
    <summary>Financial adjustment</summary>
    <form className="mt-3 grid gap-2" onSubmit={event => {
      event.preventDefault();
      const { operation, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
      write.mutate({ path: "/compensation/" + operation, body: {
        ...fields, invoiceId: dataset === "invoice" ? row.id : row.invoiceId,
        ...(dataset === "payment" ? { paymentId: row.id } : {}),
      } });
    }}>
      <label>Adjustment type<select className={inputClass} name="operation">
        {dataset === "payment" ? <option value="reverse-payment">Reverse payment</option> : <>
          <option value="credit-note">Issue credit note</option><option value="void-invoice">Void same-day unpaid invoice</option>
        </>}
      </select></label>
      <label>Adjustment reference<input className={inputClass} name="reference" required maxLength={64} pattern="[A-Za-z0-9_.-]+"/></label>
      <label>Reason<input className={inputClass} name="reason" required minLength={8} maxLength={250}/></label>
      <button className={buttonClass} disabled={write.isPending}>Post adjustment</button><Feedback write={write}/>
    </form>
  </details>;
}

function DocumentUpload({ invoiceId }: { invoiceId: string }) {
  const write = useWrite();
  const [error, setError] = useState("");
  return <details className="my-3 rounded-lg border p-3">
    <summary>Private invoice attachment</summary>
    <form className="mt-3 grid gap-2" onSubmit={async event => {
      event.preventDefault();
      setError("");
      const file = new FormData(event.currentTarget).get("file");
      if (!(file instanceof File) || !file.size || file.size > 8192) { setError("Choose a PDF up to 8 KiB."); return; }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const content = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
        write.mutate({ path: "/integrations/document", body: { invoiceId, name: file.name, content } });
      } catch { setError("The file could not be read."); }
    }}>
      <label>PDF file<input className={inputClass} type="file" name="file" accept=".pdf,application/pdf" required/></label>
      <button className={buttonClass} disabled={write.isPending}>Upload attachment</button>
      {error && <p role="alert">{error}</p>}<Feedback write={write}/>
      {text(write.data?.data?.id) && <a className={buttonClass} href={url + "/integrations/documents/" + text(write.data?.data?.id)}>Download attachment</a>}
    </form>
  </details>;
}
