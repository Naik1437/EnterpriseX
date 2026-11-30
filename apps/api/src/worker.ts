import { validateConfig } from "./config.js";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { db } from "./db.js";
import { bullPrefix } from "./redis.js";
import { deliverEmail, dispatchEmail } from "./erp/mail-worker.js";

validateConfig(true);
const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is required");
const connection = new Redis(url, { maxRetriesPerRequest: null });
connection.on("error", () => console.error(JSON.stringify({ event: "worker_redis_error" })));
const queue = new Queue("erp", { connection, prefix: bullPrefix });
const worker = new Worker("erp", async job => {
  if (job.name === "foundation.ping") return { status: "ok" };
  if (job.name === "invoice-email") return deliverEmail(job.data.id);
  throw new Error("Unknown job type");
}, { connection, concurrency: 2, prefix: bullPrefix });
worker.on("error", () => console.error(JSON.stringify({ event: "worker_error" })));
worker.on("failed", job => console.error(JSON.stringify({ event: "job_failed", jobId: job?.id })));
let dispatch: Promise<void> | undefined;
const timer = process.env.DATABASE_URL && setInterval(() => {
  dispatch ??= dispatchEmail(queue).catch(() => {
    console.error(JSON.stringify({ event: "outbox_dispatch_failed" }));
  }).finally(() => { dispatch = undefined; });
}, 2000);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    if (timer) clearInterval(timer);
    const deadline = setTimeout(() => process.exit(1), 10000).unref();
    await dispatch;
    await worker.close();
    await queue.close();
    await db.$disconnect();
    connection.disconnect();
    clearTimeout(deadline);
  });
}
