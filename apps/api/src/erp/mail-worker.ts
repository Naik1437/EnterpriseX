import { z } from "zod";
import { db } from "../db.js";
import type { Queue } from "bullmq";

const payloadSchema = z.object({ number: z.string(), total: z.string(), currency: z.string() });
export async function dispatchEmail(queue: Queue) {
  const stale = new Date(Date.now() - 60_000);
  await db.$transaction(async tx => {
    await tx.$executeRaw`UPDATE "EmailDelivery" SET state='UNCERTAIN',"updatedAt"=now()
      WHERE state='SENDING' AND "updatedAt"<${stale}`;
    await tx.backgroundJob.updateMany({
      where: { kind: "invoice-email", state: "RUNNING", updatedAt: { lt: stale } }, data: { state: "FAILED" },
    });
  });
  const pending = await db.backgroundJob.findMany({
    where: { kind: "invoice-email", state: "QUEUED" }, orderBy: { createdAt: "asc" }, take: 25,
  });
  for (const job of pending) await queue.add("invoice-email", { id: job.id }, {
    jobId: job.id + "-" + job.attempts, removeOnComplete: true, removeOnFail: true,
  });
}
export function classifyMailError(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return cause && typeof cause === "object" && "code" in cause &&
    ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(String(cause.code)) ? "REJECTED" : "UNCERTAIN";
}
export async function deliverEmail(id: string) {
  const claimed = await db.$transaction(async tx => {
    const job = await tx.backgroundJob.updateMany({
      where: { id, kind: "invoice-email", state: "QUEUED" }, data: { state: "RUNNING", attempts: { increment: 1 } },
    });
    if (!job.count) return false;
    const updated = await tx.$executeRaw`INSERT INTO "EmailDelivery" ("jobId",state) VALUES (${id}::uuid,'SENDING')
      ON CONFLICT ("jobId") DO UPDATE SET state='SENDING',"updatedAt"=now() WHERE "EmailDelivery".state='REJECTED'`;
    if (!updated) {
      await tx.backgroundJob.update({ where: { id }, data: { state: "FAILED" } });
      return false;
    }
    return true;
  });
  if (!claimed) return { status: "skipped" };
  let outcome: "REJECTED" | "UNCERTAIN" | "DELIVERED" = "REJECTED";
  let providerId: string | null = null;
  try {
    const job = await db.backgroundJob.findUniqueOrThrow({ where: { id } });
    const payload = payloadSchema.parse(job.payload);
    const subject = "Invoice " + payload.number;
    const text = payload.total + " " + payload.currency + "\nJob " + id;
    const resendKey = process.env.RESEND_API_KEY;
    const recipient = process.env.MAIL_TO;
    const origin = process.env.MAILPIT_URL;
    const credential = process.env.MAILPIT_PASSWORD;
    if (!(resendKey && recipient) && !(origin && credential)) throw new Error("Mail provider unavailable");
    // Hosted delivery uses Resend; its Idempotency-Key (the job ID) makes a retried send deliver at most once.
    const send = () => resendKey && recipient ? fetch("https://api.resend.com/emails", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + resendKey, "idempotency-key": "invoice-email-" + id },
      body: JSON.stringify({ from: process.env.MAIL_FROM ?? "EnterpriseX <onboarding@resend.dev>", to: [recipient], subject, text }),
      signal: AbortSignal.timeout(5000),
    }) : fetch(new URL("/api/v1/send", origin!), {
      method: "POST", headers: {
        "content-type": "application/json",
        authorization: "Basic " + Buffer.from("erp:" + credential!).toString("base64"),
      },
      body: JSON.stringify({
        From: { Email: "erp@example.test" }, To: [{ Email: "finance@example.test" }],
        Subject: subject, Text: text,
      }),
      signal: AbortSignal.timeout(3000),
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      let response: Response;
      try { response = await send(); } catch (error) { outcome = classifyMailError(error); break; }
      if (response.ok) {
        outcome = "DELIVERED";
        const receipt = await response.json().catch(() => null);
        providerId = typeof receipt?.ID === "string" ? receipt.ID : typeof receipt?.id === "string" ? receipt.id : null;
        break;
      }
      await response.body?.cancel();
      outcome = [400,401,403,404,413,415,422,429].includes(response.status) ? "REJECTED" : "UNCERTAIN";
      if (response.status !== 429 || attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
    }
  } finally {
    await db.$transaction(async tx => {
      await tx.$executeRaw`UPDATE "EmailDelivery" SET state=${outcome},"providerId"=${providerId},"updatedAt"=now()
        WHERE "jobId"=${id}::uuid AND state='SENDING'`;
      await tx.backgroundJob.updateMany({ where: { id, state: "RUNNING" }, data: { state: outcome === "DELIVERED" ? "SUCCEEDED" : "FAILED" } });
    });
  }
  if (outcome !== "DELIVERED") throw new Error("Invoice email requires review");
  return { status: "sent" };
}
