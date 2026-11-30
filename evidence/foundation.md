# Local foundation verification

Implementation commit: `9670fee`. Verification used a dedicated EnterpriseX Compose project and synthetic accounts.

| Check | Observed result |
|---|---|
| Prisma generation | Prisma Client 6.19.3 generated |
| `npm run check` | API and web TypeScript checks passed |
| `npm test` | 2 passed, 0 failed. Password hashing and resource scope checks |
| `npm audit --audit-level=high` | 0 vulnerabilities reported |
| Next.js production build | Build, TypeScript and static generation passed |
| Migration deployment | Two migrations applied against a fresh PostgreSQL volume. A repeat deployment reported no pending migrations |
| PostgreSQL smoke | Cross-organization FK and reversed financial period rejected. Numeric addition was exact. Fixtures rolled back |
| Synthetic seed | Six roles, scoped grants, demo organization and master data seeded |
| FastAPI tests | 2 passed. Starlette emitted a TestClient deprecation warning |
| BullMQ smoke | Worker completed a real `foundation.ping` in Redis |
| HTTP stack tests | 3 passed. All six roles signed in, module boundaries denied unauthorized access, refresh replay revoked the family, cross-origin login returned 403 and throttling returned 429 |
| Baseline Compose | Web, API, FastAPI, PostgreSQL and Redis healthy. Migration exited 0 and the worker completed a smoke job |
| Network isolation | Backend inspection returned true for internal mode. Finance loopback port 8008 was withdrawn after diagnostic testing and Express readiness remained ready |
| Nginx | Configuration validation and reload passed. Proxy root and health returned 200. Unauthenticated API request returned 401 |

The foundation checks cover infrastructure, authentication and authorization at the module boundary. Browser rendering and ERP transaction behavior remain pending. Hosted CI, cloud reachability, cloud network isolation, document storage and a cloud worker run have no execution evidence.
