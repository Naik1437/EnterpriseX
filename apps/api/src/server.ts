import { validateConfig } from "./config.js";
import { app } from "./app.js";
import { db } from "./db.js";
import { disconnectRedis } from "./redis.js";

validateConfig();
const server = app.listen(Number(process.env.PORT ?? 4008), "0.0.0.0");
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    const deadline = setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async () => {
      disconnectRedis();
      await db.$disconnect();
      clearTimeout(deadline);
    });
  });
}
