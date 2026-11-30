# EnterpriseX ERP

Project 08 connects purchase-to-pay, order-to-cash, inventory, accounting and scoped reporting. Use only synthetic data in local testing.

## Local run

Install Docker Compose v2. Check that 3008, 4008, 8008 and 8089 are available before starting. Copy .env.example to .env and replace the three password and key placeholders. Use hex for POSTGRES_PASSWORD so it is safe in a PostgreSQL URL. Set WEB_ORIGIN to the browser's exact origin. A comma-separated list can enable both http://localhost:3008 and http://localhost:8089.

```sh
docker compose up --build --wait
docker compose ps
docker compose run --rm --no-deps -e ALLOW_SYNTHETIC_SEED=true -e SEED_PASSWORD api npm run seed -w @enterprisex/api
```

Export SEED_PASSWORD in your shell before the seed command. Seed uses synthetic accounts named procurement, warehouse, sales, finance, manager and admin at example.test. All six use the supplied local demo password. Seed can be rerun and retains existing passwords. The migration service automatically applies committed migrations before the API starts.

Open http://localhost:3008, or use the proxy at http://localhost:8089. Express listens at localhost:4008. Finance uses container port 8008 on the internal network. For explicit loopback-only diagnostics, pass `-f compose.yaml -f compose.debug.yaml` to the up command.

## Verification

```sh
npm ci
npm run generate
npm run check
npm test
docker compose exec -T finance python -m pytest -q -p no:cacheprovider
node --test scripts/stack.test.mjs
```

The stack test requires the diagnostic override and the exported synthetic password. See [architecture and deployment](docs/architecture.md).

## Hosted deployment

- Application: https://enterprisex.vercel.app
- API base: https://enterprisex.vercel.app/api/v1
- CI: https://github.com/Naik1437/EnterpriseX/actions

Production runs on Vercel Hobby. It uses Next.js, Express and FastAPI services and the `erp-worker` Daemon (Public Beta), with a free Neon PostgreSQL and a free shared Redis under the `enterprisex:` key namespace. To redeploy, set the variables listed in deploy/cloud.env.example with `vercel env add`, apply migrations with `prisma migrate deploy` against the direct (unpooled) Neon URL, then run `vercel deploy --prod`. The FastAPI reporting connection must use the direct Neon endpoint, because the pooler rejects the `statement_timeout` startup option. Current CI/deployment verification and limitations are in [evidence/gap-closure.md](evidence/gap-closure.md); the earlier [deployment snapshot](evidence/deployment.md) is historical.

## Migration discipline

Make schema changes in a new, reviewed migration. When changing a deployable schema, introduce compatible columns first, backfill, switch readers and writers, then remove obsolete columns in a later release. CI starts an isolated Compose database and reruns migration deployment to check repeat execution. `main` is protected: pull requests and the `lint`, `unit`, `security` and `integration-build-e2e` checks are required.

## Assessment references

| Assessment | Implementation and evidence |
|---|---|
| A01 Frontend | Role-aware dashboard and transactional forms in apps/web/app |
| A02 Backend | Versioned REST resources in apps/api/src/erp |
| A03 Database | Prisma schema and additive SQL integrity migrations |
| A04 Authorization | Role grants, scope policy, limits, self-approval guard and transactional audit |
| A05 Python processing | [Finance processing examples](docs/finance-processing.md) and pytest |
| A06 Analytics | Scoped PostgreSQL aggregates passed to private FastAPI |
| A07 Workflows | [Business rules, ER and request flow](docs/business.md) |
| A08 Integrations | Mailpit, private PostgreSQL PDF storage, vendor sandbox and CSV import/export |
| A09 Containers | Baseline Compose, diagnostic override and private dependencies |
| A10 Git governance | CODEOWNERS, PR template and [release governance](docs/deployment.md) |
| A11 CI | ERP verification workflow with test, security, migration and deployment configuration checks |
| A12 Regression | Node tests, Vitest, Supertest, React Testing Library, pytest/HTTPX and Playwright |
| A13 API documentation | [OpenAPI](docs/openapi.json) and [Postman](docs/EnterpriseX.postman_collection.json) |
| A14 Deployment | [TLS configuration, monitoring and backup/restore](docs/deployment.md) |
| A15 Incidents | [Runbook and reproducible incident checks](docs/incidents.md) |

For the consolidated local run on Windows, start the stack with the diagnostic override, seed synthetic data, then run scripts/verify.ps1. Chrome must be available. The script returns the stack to the private baseline. Use the CI workflow for the equivalent Linux command sequence. For the focused capstone, export the local synthetic SEED_PASSWORD and run node --test scripts/erp.test.mjs. The scripted capstone adds uniquely named demo business records. The optional ERP_TEST_MAIL_FAILURE=1 flag stops and restarts only the local EnterpriseX Mailpit container.

See the [traceability matrix](EnterpriseX_Requirement_Traceability_Matrix.md) and [architecture](docs/architecture.md) for current status and cloud limitations.

For final repair controls, reporting definitions, access administration, staging and hosted prerequisites, see [the final repair guide](docs/final-repairs.md).
