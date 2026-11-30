# Hosted CI and Vercel deployment evidence

> **Historical snapshot:** this page records the earlier `f26ca12` deployment state. Its statements that hosted CI, production deployment, cloud backup, and monitoring were still open have been superseded. Use [the gap-closure record](gap-closure.md) for the current `d66fda6` CI/CD, production, monitoring, backup, coverage, contract, and incident evidence. The private-networking and hosted-email blockers remain current.

Recorded 2026-11-30 from CLI output. Secrets were generated locally and set directly as Vercel environment variables. None are in the repository.

## GitHub governance

| Item | Result |
|---|---|
| Repository | https://github.com/Naik1437/EnterpriseX (public, owner approved; needed for free branch protection) |
| Secret scan | `scripts/secret-scan.mjs` passed, history pattern scan found only placeholders, release `v0.4.0-local` has no assets |
| Branch protection on `main` | Required status checks `lint`, `unit`, `security`, `integration-build-e2e` (strict/up to date), pull request required, linear history, force push and deletion disabled, conversation resolution required |
| Known gaps | 0 required approvals (sole maintainer cannot self-approve), admins not enforced, no independent human review |
| Reviewed change | PR #2 (Redis namespaces and worker Daemon) merged by squash after all required checks passed |

## Hosted CI

| Run | Trigger | Result |
|---|---|---|
| https://github.com/Naik1437/EnterpriseX/actions/runs/46375819709 | workflow_dispatch on `main` | lint, security, unit, integration-build-e2e passed |
| https://github.com/Naik1437/EnterpriseX/actions/runs/46376805004 | PR #2 | all required jobs passed; deployment-gate skipped (dispatch only) |

Actions were disabled on the repository and were enabled for this run. Public repositories use standard GitHub-hosted runners without minute charges. The `ERP_HOSTED_CI=enabled` repository variable gates the jobs.

## Vercel production

| Item | Result |
|---|---|
| Application URL | https://enterprisex.vercel.app |
| API base URL | https://enterprisex.vercel.app/api/v1 |
| Plan | Hobby (₹0) |
| Services | Next.js `web`, Express `api`, FastAPI `finance` (bound to the API through a service binding, no public rewrite) |
| Worker | `erp-worker` Vercel Daemon (Public Beta), 1 × 1 GiB in iad1, status ready. Hobby quotas stop the daemon when exhausted. It is not billed |
| Database | New Neon `enterprisex-db`, plan `free_v3`, iad1. 9 migrations applied with `prisma migrate deploy`, synthetic seed loaded |
| Reporting role | `erp_reporting`, SELECT only, `default_transaction_read_only=on`, direct endpoint (the Neon pooler rejects the `statement_timeout` startup option) |
| Redis | Existing `clientsphere-redis` (Redis Cloud Free 30 MB) shared with owner approval. Before use: 0 keys, 2.13 MB used, `noeviction`, TLS. After use: all 10 keys under `enterprisex:`, 3.7 MB used, 5 clients |

## Live checks

| Check | Result |
|---|---|
| HTTPS | `/`, `/healthz`, `/readyz` 200 over TLS. HSTS `max-age=31536000; includeSubDomains`. `x-request-id` returned |
| Readiness | `/readyz` returned `ready` (PostgreSQL, Redis and FastAPI reachable) |
| Authentication | Six synthetic roles signed in. `/api/v1/me` without a session returned 401 |
| Purchase to pay | Purchase, submit, approve, receive, invoice 62.5000 and full payment posted. Wrong-role approval 403, second invoice on the same order 409, overpayment 422 |
| Order to cash | Sale, fulfill, invoice 60.0000 and collection posted |
| Ledger | Invoice journal debits equal credits |
| Authorization | Warehouse invoice read 403 |
| Reporting | `/erp/records/summary` 200 from FastAPI, including AP ageing and procurement cycle metrics |
| Persistence | The purchase order reread as POSTED from Neon |
| Background job | The daemon claimed the invoice email job and recorded FAILED after 1 attempt because no hosted SMTP sandbox is configured. The job stays retryable through the authorized retry endpoint |

## Network boundary

FastAPI has no public route. It is reachable only through the Vercel service binding. Neon and Redis Cloud are reached over TLS-encrypted connections to provider endpoints that are publicly addressable with credentials. This is not private networking. Private database networking needs a paid capability and stays a documented limitation.

## Remaining limitations

- Hosted email delivery is not configured. Mailpit is local only.
- Backup and restore evidence is local. Neon free point-in-time restore was not exercised.
- Monitoring is Vercel logs, `/readyz` and the protected `/api/v1/erp/metrics`, with no alerting.
- Daemons are in Public Beta and run only for production deployments.
- Deployment from CI is not automated. Production was deployed with the Vercel CLI from the merged `main`.
