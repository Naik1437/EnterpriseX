#!/bin/sh
set -eu
database="erp_restore_$(date +%s)_$$"
backup="$(mktemp)"
created=false
cleanup() {
  if [ "$created" = true ]; then dropdb -U erp "$database"; fi
  rm -f "$backup"
}
trap cleanup EXIT
pg_dump -U erp -Fc erp > "$backup"
test -s "$backup"
sha256sum "$backup" | cut -d' ' -f1
createdb -U erp "$database"
created=true
pg_restore --exit-on-error -U erp -d "$database" "$backup"
query='SELECT (SELECT count(*) FROM "Organization"), (SELECT count(*) FROM "Invoice"), (SELECT count(*) FROM "Journal"), (SELECT count(*) FROM "StockMovement");'
source_counts="$(psql -XAt -U erp -d erp -c "$query")"
restored_counts="$(psql -XAt -U erp -d "$database" -c "$query")"
test "$source_counts" = "$restored_counts"
echo "Restore verified (organizations|invoices|journals|movements): $restored_counts"

