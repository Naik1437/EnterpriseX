# EnterpriseX ERP

Foundation for Project 08. The workspace provides login and scoped module navigation with empty dashboard states. Business workflow endpoints and financial reporting are scheduled for later implementation.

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

## Migration discipline

Make schema changes in a new, reviewed migration. When changing a deployable schema, introduce compatible columns first, backfill, switch readers and writers, then remove obsolete columns in a later release. CI starts an isolated Compose database and reruns migration deployment to check repeat execution. Branch protection, required CI checks and release tags are repository-hosting follow-ups.
