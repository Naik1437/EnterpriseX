import { webhookInput } from "./schemas.js";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Router, raw } from "express";
import { z } from "zod";
import { db } from "../db.js";
import { requireRule } from "./policy.js";

export async function fetchVendorStatus(code: string) {
  const origin = process.env.VENDOR_MOCK_URL ?? process.env.FINANCE_URL;
  const key = process.env.FINANCE_SERVICE_KEY;
  requireRule(origin && key, "VENDOR_UNAVAILABLE", 503);
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(new URL("/api/v1/vendor/" + encodeURIComponent(code), origin), {
      headers: { "x-service-key": key }, signal: AbortSignal.timeout(1400),
    }).catch(() => null);
    if (response?.ok) return z.object({ data: z.object({ sandbox: z.literal(true),
      vendorCode: z.literal(code), acceptingOrders: z.boolean() }).strict() }).parse(await response.json()).data;
    if (response && response.status !== 429 && response.status < 500) break;
    await response?.body?.cancel();
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 150 * 2 ** attempt));
  }
  requireRule(false, "VENDOR_UNAVAILABLE", 503);
}

export const vendorWebhook = Router();
vendorWebhook.post("/", raw({ type: "application/json", limit: "16kb" }), async (req, res) => {
  const key = process.env.VENDOR_WEBHOOK_SECRET;
  const timestamp = req.get("x-vendor-timestamp") ?? "";
  const signature = req.get("x-vendor-signature") ?? "";
  requireRule(key && /^\d{10}$/.test(timestamp) && /^[a-f0-9]{64}$/.test(signature)
    && Math.abs(Date.now() - Number(timestamp) * 1000) <= 300_000 && Buffer.isBuffer(req.body), "WEBHOOK_DENIED", 403);
  const expected = createHmac("sha256", key).update(timestamp + ".").update(req.body).digest();
  requireRule(timingSafeEqual(expected, Buffer.from(signature, "hex")), "WEBHOOK_DENIED", 403);
  let payload: unknown;
  try { payload = JSON.parse(req.body.toString("utf8")); } catch { requireRule(false, "INVALID_INPUT", 400); }
  const event = webhookInput.parse(payload);
  const digest = createHash("sha256").update(req.body).digest("hex");
  const inserted = await db.$transaction(async tx => {
    const { organizationId, vendorId, eventId } = event;
    requireRule(await tx.vendor.count({ where: { id: vendorId, organizationId } }), "NOT_FOUND", 404);
    const added = await tx.$executeRaw`INSERT INTO "VendorWebhookEvent" ("organizationId","vendorId","eventId",digest,payload)
      VALUES (${organizationId}::uuid,${vendorId}::uuid,${eventId}::uuid,${digest},${JSON.stringify(event)}::jsonb)
      ON CONFLICT DO NOTHING`;
    if (!added) {
      const [existing] = await tx.$queryRaw<{ digest: string }[]>`SELECT digest FROM "VendorWebhookEvent"
        WHERE "organizationId"=${organizationId}::uuid AND "vendorId"=${vendorId}::uuid AND "eventId"=${eventId}::uuid`;
      requireRule(existing?.digest === digest, "WEBHOOK_EVENT_CONFLICT");
    } else await tx.auditRecord.create({ data: { organizationId, entity: "vendor", entityId: vendorId,
      action: "vendor-webhook", requestId: res.locals.requestId, details: { eventId } } });
    return added;
  });
  res.status(inserted ? 202 : 200).json({ data: { accepted: true, duplicate: !inserted } });
});
