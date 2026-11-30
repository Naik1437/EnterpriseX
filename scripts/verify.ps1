$ErrorActionPreference = 'Stop'
$env:SEED_PASSWORD = ((Get-Content .env | Where-Object { $_ -match '^SEED_PASSWORD=' }) -split '=',2)[1]
$env:VENDOR_WEBHOOK_SECRET = ((Get-Content .env | Where-Object { $_ -match '^VENDOR_WEBHOOK_SECRET=' }) -split '=',2)[1]
$env:PLAYWRIGHT_CHANNEL = 'chrome'
$env:ERP_TEST_MAIL_FAILURE = '1'
if (!$env:SEED_PASSWORD) { throw 'Missing local synthetic seed password' }
function Check { if ($LASTEXITCODE) { throw "Verification command failed with exit code $LASTEXITCODE" } }
try {
  npm.cmd exec -- eslint apps scripts
  Check
  npm.cmd run check
  Check
  npm.cmd test
  Check
  npm.cmd exec -w @enterprisex/api -- vitest run test/contracts.spec.ts --coverage --coverage.include=src/**/*.ts --coverage.reporter=text --coverage.reporter=json-summary
  Check
  npm.cmd exec -w @enterprisex/web -- vitest run app/erp-panels.spec.tsx --coverage --coverage.include=app/*.tsx --coverage.reporter=text --coverage.reporter=json-summary
  Check
  npm.cmd audit --audit-level=high
  Check
  node --test scripts/stack.test.mjs scripts/erp.test.mjs scripts/repairs.test.mjs
  Check
  docker compose exec -T -e COVERAGE_FILE=/tmp/erp.finance.coverage finance python -m pytest -q -s -p no:cacheprovider --cov=main --cov=processing --cov=reporting --cov-report=term --cov-report=json:/tmp/finance-coverage.json
  Check
  docker compose exec -T finance cat /tmp/finance-coverage.json | Set-Content -Encoding UTF8 evidence/final-python-coverage.json
  Check
  docker compose exec -T api node scripts/worker-smoke.mjs
  Check
  docker compose exec -T api npm run migrate -w @enterprisex/api
  Check
  foreach ($path in 'scripts/db-smoke.sql','scripts/incident-fixtures.sql','scripts/incidents.sql') {
    Get-Content $path -Raw | docker compose exec -T db psql -U erp -d erp
    Check
  }
  (Get-Content scripts/backup-restore.sh -Raw).Replace("`r`n","`n") | docker compose exec -T db sh -c "tr -d '\r' | sh"
  Check
  npm.cmd exec -w @enterprisex/web -- playwright test
  Check
  $env:STAGING_ORIGIN = 'http://localhost:13008'
  docker compose -f compose.yaml -f compose.staging.yaml config --quiet
  Check
  $env:PRODUCTION_ORIGIN = 'https://enterprise-demo.example'
  $env:ERP_TLS_DIR = './deploy'
  docker compose -f compose.yaml -f compose.production.yaml config --quiet
  Check
} finally {
  docker compose up --no-build --wait
  Check
}
docker compose ps -a
Check
docker network inspect enterprisex_backend --format '{{.Internal}}'
Check
