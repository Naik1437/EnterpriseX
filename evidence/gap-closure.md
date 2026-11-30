# Final gap closure evidence

Recorded 2026-11-30. Local checks ran against the isolated EnterpriseX Docker project. Production checks ran against https://enterprisex.vercel.app. Hosted results for the merge commit are in the repository Actions history (workflow "ERP verification", job `deploy-production`) and in issues labeled `production-alert`.

| Gap | Status | Evidence |
|---|---|---|
| Hosted email | BLOCKED | The Resend free plan is available, but the Vercel integration requires a sending domain the owner controls. `vercel.app` cannot carry Resend DNS records. The worker now supports Resend (`RESEND_API_KEY`, `MAIL_TO`) with the job ID as the Resend `Idempotency-Key`. The local Mailpit delivery and retry path stays verified |
| Production backup | VERIFIED | `scripts/cloud-backup-restore.sh`, [cloud-backup-restore.log](cloud-backup-restore.log). Read-only `pg_dump` of Neon restored into a disposable network-isolated container. All 12 table counts matched, 0 unbalanced journals. The archive is AES-256-GCM encrypted outside the repository and the container was removed |
| Alerting | VERIFIED after the post-merge demonstration | `.github/workflows/monitor.yml` probes health, readiness and the web page every 15 minutes with retries. It opens or updates an assigned `production-alert` issue on failure, which notifies the owner, and closes it on recovery. A manual `simulate_failure` run probes a missing path, so production is never disturbed |
| CI/CD deploy | VERIFIED after the post-merge run | The `deploy-production` job runs only on pushes to protected `main` after `lint`, `unit`, `security` and `integration-build-e2e` pass. It uses the encrypted `VERCEL_TOKEN` secret and the `production` environment, which is limited to protected branches. It applies pending migrations, deploys, then smoke-checks `/readyz`. A non-cancelling `production-deploy` concurrency group, main-run non-cancellation and `git.deploymentEnabled=false` prevent duplicate deployments |
| Coverage | VERIFIED | Line coverage: API 13.35% to 75.37% (vitest v8, `src/**/*.ts`). Web 13.69% to 90.47% (`app/*.tsx`). Python unchanged at 86% |
| API contracts | VERIFIED | `apps/api/test/live-contract.spec.ts` validates every live request and response against `docs/openapi.json` with Ajv (draft 2020-12) and fails on undocumented operations or status codes |
| Incidents | VERIFIED | `scripts/incident-drills.sql`, [incident-drills.log](incident-drills.log). Five drills: inject, detect, recover, detector clean, regression guard. All rolled back on an isolated database and run in CI |
| Private networking | BLOCKED | No zero-cost option. Vercel Secure Compute is Enterprise-only, Neon private networking needs a paid plan, and Redis Cloud VPC peering needs a paid subscription. Database and Redis traffic is TLS to public provider endpoints, which is not private networking |
| Governance | PARTIAL | Review-ready PR with all required checks passing. No independent human approval exists and none is claimed |

## Contract discrepancies fixed

- Every 200 JSON response previously had an empty schema. Responses now use `Envelope`, `Page` or `Status` schemas (66 operations, 0 empty response schemas).
- `/readyz` 503 returns `{status:"unavailable"}` but was documented as the Error schema.
- The vendor webhook 202 returns a JSON envelope but was documented with no body.

## New tests

- `apps/api/test/live-contract.spec.ts`: 7 tests. Authentication and refresh-token replay, module and scope denials, purchase-to-pay with idempotency, duplicate invoices and overpayment, rejection, cancellation, receipt and shipment reversal, journals and periods, CSV import, documents, email jobs, signed webhooks and replay rejection.
- `apps/web/app/erp-workflows.spec.tsx`: 12 tests. Scoped order creation, approval denial with idempotent retry, invoice matching, payment, credit note, payment reversal, attachment validation, admin-only forms, confirmed period close, metrics and pagination.
- `apps/web/app/page.spec.tsx`: 3 tests. Sign-in validation, wrong credentials, unavailable service, session refresh and sign-out.
