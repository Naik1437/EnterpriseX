export function validateConfig(worker = false) {
  const required = worker ? ["DATABASE_URL", "REDIS_URL", "MAILPIT_PASSWORD"] :
    ["DATABASE_URL", "REDIS_URL", "JWT_SECRET", "FINANCE_SERVICE_KEY", "WEB_ORIGIN"];
  for (const key of required) if (!process.env[key]?.trim()) throw new Error("Missing configuration: " + key);
  const database = new URL(process.env.DATABASE_URL!);
  if (!database.username || !database.password) throw new Error("Database credentials are required");
  const secrets = [decodeURIComponent(database.password), process.env.JWT_SECRET,
    process.env.FINANCE_SERVICE_KEY, process.env.MAILPIT_PASSWORD].filter(Boolean);
  if (new Set(secrets).size !== secrets.length) throw new Error("Service credentials must be independent");
  if (!worker && Buffer.byteLength(process.env.JWT_SECRET!) < 32) throw new Error("JWT_SECRET is too short");
}
