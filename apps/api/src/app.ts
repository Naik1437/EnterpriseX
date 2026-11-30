import { vendorWebhook } from "./erp/vendor-http.js";
import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { Prisma } from "@prisma/client";
import { erp } from "./erp/routes.js";
import { BusinessError } from "./erp/policy.js";
import cookieParser from "cookie-parser";
import { redisClient } from "./redis.js";
import { z } from "zod";
import { actor, auth } from "./auth.js";
import { covers, modules } from "./access.js";
import { db } from "./db.js";

export const app = express();
app.disable("x-powered-by");
app.use((req, res, next) => {
  const requestId = randomUUID();
  const start = performance.now();
  res.locals.requestId = requestId;
  res.setHeader("x-request-id", requestId);
  res.on("finish", () => console.log(JSON.stringify({
    requestId, method: req.method, status: res.statusCode, durationMs: Math.round(performance.now() - start),
  })));
  next();
});
app.use("/api/v1/webhooks/vendor", helmet(), vendorWebhook);
app.use(helmet(), express.json({ limit: "16kb" }), cookieParser());
app.get("/healthz", (_, res) => res.json({ status: "ok" }));
app.get("/readyz", async (_, res) => {
  if (!process.env.REDIS_URL || !process.env.WEB_ORIGIN || Buffer.byteLength(process.env.JWT_SECRET ?? "") < 32) return res.status(503).json({ status: "unavailable" });
  try {
    await Promise.all([redisClient().ping(), db.$queryRaw`SELECT 1`]);
    if (process.env.FINANCE_URL) {
      const finance = await fetch(new URL("/readyz", process.env.FINANCE_URL), { signal: AbortSignal.timeout(1200) });
      if (!finance.ok) return res.status(503).json({ status: "unavailable" });
    }
    return res.json({ status: "ready" });
  } catch {
    return res.status(503).json({ status: "unavailable" });
  }
});
app.use("/api/v1/auth", auth);
const scope = z.object({
  branchId: z.string().uuid().nullable(), departmentId: z.string().uuid().nullable(),
  warehouseId: z.string().uuid().nullable(),
}).strict();
app.get("/api/v1/me", async (req, res) => {
  const user = await actor(req.cookies.erp_access);
  res.setHeader("Cache-Control", "no-store");
  if (!user) return res.status(401).json({ error: { code: "UNAUTHORIZED", requestId: res.locals.requestId } });
  const grants = user.grant_user;
  const permissions = await db.permission.findMany({
    where: { role: { in: grants.map(grant => grant.role) }, action: "read" },
  });
  return res.json({ data: {
    email: user.email, grants: grants.map(({ branchId, departmentId, warehouseId, role }) => ({ branchId, departmentId, warehouseId, modules: permissions.filter(permission => permission.role === role).map(permission => permission.module) })), roles: [...new Set(grants.map(grant => grant.role))],
    modules: [...new Set(permissions.map(permission => permission.module))],
  } });
});
app.get("/api/v1/modules/:module", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const user = await actor(req.cookies.erp_access);
  if (!user) return res.status(401).json({ error: { code: "UNAUTHORIZED", requestId: res.locals.requestId } });
  const module = z.enum(modules).safeParse(req.params.module);
  const target = scope.safeParse({
    branchId: req.query.branchId ?? null, departmentId: req.query.departmentId ?? null,
    warehouseId: req.query.warehouseId ?? null,
  });
  if (!module.success || !target.success) return res.status(400).json({ error: { code: "INVALID_INPUT", requestId: res.locals.requestId } });
  const organizationId = user.organizationId;
  const roles = user.grant_user.filter(grant => covers(grant, { organizationId, ...target.data })).map(grant => grant.role);
  const permission = await db.permission.findFirst({ where: { role: { in: roles }, module: module.data, action: "read" } });
  if (!permission) return res.status(403).json({ error: { code: "FORBIDDEN", requestId: res.locals.requestId } });
  const { branchId, departmentId, warehouseId } = target.data;
  const [branch, department, warehouse] = await Promise.all([
    branchId ? db.branch.count({ where: { id: branchId, organizationId } }) : 1,
    departmentId ? db.department.count({ where: { id: departmentId, organizationId, branchId: branchId ?? "00000000-0000-0000-0000-000000000000" } }) : 1,
    warehouseId ? db.warehouse.count({ where: { id: warehouseId, organizationId, branchId: branchId ?? "00000000-0000-0000-0000-000000000000" } }) : 1,
  ]);
  if (!branch || !department || !warehouse) return res.status(404).json({ error: { code: "SCOPE_NOT_FOUND", requestId: res.locals.requestId } });
  const filters = { organizationId, ...(branchId ? { branchId } : {}),
    ...(departmentId ? { departmentId } : {}), ...(warehouseId ? { warehouseId } : {}) };
  const count = await (async () => {
    switch (module.data) {
      case "procurement": return db.purchaseOrder.count({ where: filters });
      case "approvals": return db.purchaseOrder.count({ where: { ...filters, status: "SUBMITTED" } });
      case "inventory": return db.purchaseOrder.count({ where: { ...filters, status: "APPROVED" } });
      case "sales": return db.salesOrder.count({ where: filters });
      case "vendors": return db.vendor.count({ where: { organizationId, active: true } });
      case "finance": return db.invoice.count({ where: { organizationId, OR: [{ purchaseOrder: filters }, { salesOrder: filters }] } });
      case "executive": return db.salesOrder.count({ where: filters });
      case "admin": return branchId || departmentId || warehouseId ? null : db.auditRecord.count({ where: { organizationId } });
    }
  })();
  return res.json({ data: [{ module: module.data, count, scope: target.data }] });
});
app.use("/api/v1/erp", erp);
app.use((_req, res) => res.status(404).json({ error: { code: "NOT_FOUND", requestId: res.locals.requestId } }));
const errors: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof BusinessError || err instanceof z.ZodError || (err instanceof Prisma.PrismaClientKnownRequestError && (["P2002","P2003","P2004","P2020"].includes(err.code) || err.code === "P2010" && ["23505","23503","23514"].includes(String(err.meta?.code))))) {
    const status = err instanceof BusinessError ? err.status : err instanceof z.ZodError ? 400 : 409;
    const code = err instanceof BusinessError ? err.code : err instanceof z.ZodError ? "INVALID_INPUT" : "CONSTRAINT_CONFLICT";
    res.status(status).json({ error: { code, requestId: res.locals.requestId } });
    return;
  }
  const status = err.status === 400 || err.status === 413 ? err.status : 500;
  if (status === 500) console.error(JSON.stringify({ requestId: res.locals.requestId, event: "request_failed" }));
  res.status(status).json({ error: { code: status === 500 ? "INTERNAL_ERROR" : "INVALID_INPUT", requestId: res.locals.requestId } });
};
app.use(errors);
export default app;
