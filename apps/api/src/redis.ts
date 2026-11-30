import { Redis } from "ioredis";

// Every EnterpriseX key lives under one namespace so a shared Redis never collides with other apps.
export const redisNamespace = "enterprisex";
export const bullPrefix = redisNamespace + ":bull";

let connection: Redis | undefined;

export function redisClient() {
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("Redis configuration missing");
  if (!connection) {
    connection = new Redis(url, {
      lazyConnect: true,
      connectTimeout: 1000,
      commandTimeout: 1200,
      maxRetriesPerRequest: 1,
      retryStrategy: attempt => Math.min(attempt * 100, 1000),
    });
    connection.on("error", () => console.error(JSON.stringify({ event: "redis_unavailable" })));
  }
  return connection;
}

export function disconnectRedis() {
  connection?.disconnect();
  connection = undefined;
}
