# Foundation architecture

```mermaid
flowchart LR
  Browser --> Web[Next.js]
  Browser --> Proxy[Nginx]
  Proxy --> Web
  Proxy --> API[Express]
  Web --> API
  API --> DB[(PostgreSQL)]
  API --> Redis[(Redis)]
  Worker[BullMQ worker] --> Redis
  API --> Finance[FastAPI]
```

Express owns ERP and identity records. Prisma provides typed queries, scoped relation declarations and reviewed SQL migrations. PostgreSQL enforces organization identity on foreign keys and branch consistency on order and role scope edges. Monetary columns use numeric(20,4) and quantities use numeric(20,6). Represent decimal values as strings at HTTP boundaries and use Prisma Decimal for arithmetic. ERP posting serializes by organization. PostgreSQL guards posted journals, financial periods and stock balances. Express validates order, receipt and invoice consistency before committing the transaction.

FastAPI owns stateless finance processing and analytics. BullMQ handles outbox-driven invoice notification through the private Mailpit sandbox and supports an infrastructure ping. Redis and PostgreSQL have persistent volumes and no published host ports.

JWT access cookies expire after ten minutes. Every authenticated request checks the active refresh family and the user's current status. Refresh tokens are random, hashed at rest, and rotate within a family locked by a PostgreSQL advisory transaction lock. Grant scopes constrain module access. UI sessions share a same-origin API path and auth mutations require an allowed Origin header. Use HTTPS and secure cookies in cloud deployments. Redis throttles login requests per normalized account identifier. Auditable authorization management remains pending.

## Cloud deployment prerequisites

Use a dedicated EnterpriseX project. The candidate Services config keeps FastAPI without a public route. Confirm Services and Daemons eligibility on the selected Hobby account before linking. A 1 GiB continuously running Daemon exceeds the 420 GB-hour monthly memory allocation, and the active CPU allocation is five hours. Establish a bounded demo window or obtain evaluator approval for a substitute. [Vercel Services](https://vercel.com/docs/services) and [Daemon pricing](https://vercel.com/pricing)

Candidate service-only variables are DATABASE_URL for a pooled TLS Neon URL, REDIS_URL for an Upstash Redis TCP TLS URL, JWT_SECRET, WEB_ORIGIN, COOKIE_SECURE=true and BLOB_READ_WRITE_TOKEN for a dedicated private Blob store. Confirm free capacity and usage caps before provisioning. Run migrations separately using a direct database connection. Private Blob access and worker execution require deployment verification. TLS-protected external PostgreSQL and Redis endpoints still require explicit evidence or evaluator approval for the private networking criterion. Keep Docker Compose as the reproducible baseline.
The worker runs as the `erp-worker` Vercel Daemon (Public Beta), declared in `vercel.json` with one 1 GiB instance in iad1. On Hobby it draws on the free monthly Active CPU and Provisioned Memory quotas and stops when they are exhausted instead of billing. All EnterpriseX Redis keys use the `enterprisex:` namespace (BullMQ prefix `enterprisex:bull`, login counters `enterprisex:login:*`) so the shared free Redis is not polluted.

Before promotion, confirm the Redis plan supports BullMQ blocking commands and a no-eviction policy. A Redis REST URL cannot be used for these worker connections. Keep private storage tokens server-side and authorize document access through Express.
