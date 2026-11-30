# Deployment and operations

Use the local Compose baseline for testing. Vercel production is live at https://enterprisex.vercel.app (see evidence/deployment.md). The self-hosted alternative below remains available. The production Compose overlay enables TLS with an operator-supplied fullchain.pem and privkey.pem, disables direct app port publishing and exposes the HTTPS proxy. Set production values in a separate secret environment file, set PRODUCTION_ORIGIN to the HTTPS origin, and set ERP_TLS_DIR to the certificate directory. Start with `docker compose --env-file path-to-production-env -f compose.yaml -f compose.production.yaml config --quiet`. Review the rendered configuration securely before starting the stack. Do not commit credentials or certificates.

Apply migrations in order as an isolated prestart step. Take a PostgreSQL archive first and validate restorability in a separate database. Run the disposable validation with `Get-Content scripts/backup-restore.sh -Raw | docker compose exec -T db sh` while application writes are quiesced. The script compares counts, then removes its own temporary database and archive. Persist production archives separately using encrypted storage and explicit retention.

Monitor API and Finance readiness, structured request errors, queue failures and authenticated `GET /api/v1/erp/metrics`. Use the request ID to correlate Express requests with audit rows. Use the job ID for email investigations. The Mailpit integration is a local sandbox.

## Release governance

Review schema changes and run migration checks before merging. Prefer additive schema changes and deploy code compatible with old and new shapes during the transition. The custom SQL guards, partial indexes and private document table are migration-managed. Rehearse restoration before production promotion. Prepare an annotated release tag only for a verified revision, using the commit and its evidence. Hosted branch protection, CODEOWNERS enforcement, human review and GitHub CI runs still require evidence from the hosted repository.

The Vercel configuration keeps the FastAPI service off public routing. Set one distinct FINANCE_SERVICE_KEY on Express and FastAPI. The worker Daemon overlay is opt-in with a verified free usage window. Confirm binding access and free PostgreSQL and Redis connectivity before promotion. Database and Redis traffic uses TLS to provider endpoints, which is not private networking. Point FINANCE_DATABASE_URL at the read-only `erp_reporting` role on the direct Neon endpoint.
