import { Worker } from "bullmq";
import { Redis } from "ioredis";

const url = process.env.REDIS_URL;
if (!url) throw new Error("REDIS_URL is required");
const connection = new Redis(url, { maxRetriesPerRequest: null });
connection.on("error", () => console.error(JSON.stringify({ event: "worker_redis_error" })));
const worker = new Worker("erp", async job => {
  if (job.name !== "foundation.ping") throw new Error("Unknown job type");
  return { status: "ok" };
}, { connection, concurrency: 2 });
worker.on("error", () => console.error(JSON.stringify({ event: "worker_error" })));
worker.on("failed", job => console.error(JSON.stringify({ event: "job_failed", jobId: job?.id })));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await worker.close();
    connection.disconnect();
  });
}
