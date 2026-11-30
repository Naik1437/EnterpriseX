import assert from "node:assert/strict";
import { Queue, QueueEvents } from "bullmq";
import { randomUUID } from "node:crypto";
import { Redis } from "ioredis";

const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue("erp", { connection, prefix: "enterprisex:bull" });
const events = new QueueEvents("erp", { connection, prefix: "enterprisex:bull" });
try {
  await events.waitUntilReady();
  const job = await queue.add("foundation.ping", {}, { jobId: randomUUID() });
  assert.deepEqual(await job.waitUntilFinished(events, 10000), { status: "ok" });
  await job.remove();
  console.log("BullMQ foundation.ping completed.");
} finally {
  await events.close();
  await queue.close();
  connection.disconnect();
}
