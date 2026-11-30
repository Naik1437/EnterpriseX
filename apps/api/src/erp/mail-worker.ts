import { z } from "zod";
import { db } from "../db.js";
import type { Queue } from "bullmq";

const payloadSchema = z.object({ number: z.string(), total: z.string(), currency: z.string() });
export async function dispatchEmail(queue: Queue) {
  const stale = new Date(Date.now() - 60_000);
  await db.backgroundJob.updateMany({
    where: { kind: "invoice-email", state: "RUNNING", updatedAt: { lt: stale } }, data: { state: "FAILED" },
  });
  const pending = await db.backgroundJob.findMany({
    where: { kind: "invoice-email", state: "QUEUED" }, orderBy: { createdAt: "asc" }, take: 25,
  });
  for (const job of pending) await queue.add("invoice-email", { id: job.id }, {
    jobId: job.id + "-" + job.attempts, removeOnComplete: true, removeOnFail: true,
  });
}
export async function deliverEmail(id: string) {
  const claimed = await db.backgroundJob.updateMany({
    where: { id, kind: "invoice-email", state: "QUEUED" }, data: { state: "RUNNING", attempts: { increment: 1 } },
  });
  if (!claimed.count) return { status: "skipped" };
  try {
    const job = await db.backgroundJob.findUniqueOrThrow({ where: { id } });
    const payload = payloadSchema.parse(job.payload);
    const origin = process.env.MAILPIT_URL;
    const credential = process.env.MAILPIT_PASSWORD;
    if (!origin || !credential) throw new Error("Sandbox unavailable");
    const send = () => fetch(new URL("/api/v1/send", origin), {
      method: "POST", headers: {
        "content-type": "application/json",
        authorization: "Basic " + Buffer.from("erp:" + credential).toString("base64"),
      },
      body: JSON.stringify({
        From: { Email: "erp@example.test" }, To: [{ Email: "finance@example.test" }],
        Subject: "Invoice " + payload.number, Text: payload.total + " " + payload.currency + "\nJob " + id,
      }),
      signal: AbortSignal.timeout(3000),
    });
    let response = await send();
    if (response.status === 429) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 500));
      response = await send();
    }
    await response.body?.cancel();
    if (!response.ok) throw new Error("Sandbox rejected delivery");
    await db.backgroundJob.update({ where: { id }, data: { state: "SUCCEEDED" } });
    return { status: "sent" };
  } catch {
    await db.backgroundJob.update({ where: { id }, data: { state: "FAILED" } });
    throw new Error("Invoice email requires review");
  }
}
