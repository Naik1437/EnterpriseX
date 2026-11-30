#!/usr/bin/env bash
# Back up the production Neon database with a read-only pg_dump, restore it into a disposable
# local PostgreSQL container, compare row counts, encrypt the archive outside the repository and
# remove the temporary container. Production is never written to.
# Usage: SOURCE_URL=<direct Neon URL> BACKUP_DIR=<path outside repo> BACKUP_KEY=<secret> scripts/cloud-backup-restore.sh
set -euo pipefail
: "${SOURCE_URL:?set SOURCE_URL to the direct (unpooled) Neon URL}"
: "${BACKUP_DIR:?set BACKUP_DIR outside the repository}"
: "${BACKUP_KEY:?set BACKUP_KEY for archive encryption}"
IMAGE=postgres:18-alpine
NAME=enterprisex-restore-$(date +%s)
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$BACKUP_DIR"
WORK=$(mktemp -d)
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
TABLES='"Organization" "User" "PurchaseOrder" "Receipt" "SalesOrder" "Invoice" "Payment" "Journal" "JournalLine" "StockMovement" "AuditRecord" _prisma_migrations'
counts() { # $1 = psql connection args
  for t in $TABLES; do printf '%s=' "$t"; docker run --rm -i --network "${NET:-bridge}" -e PGCONNECT_TIMEOUT=10 $IMAGE psql "$1" -Atc "SELECT count(*) FROM $t"; done
}
echo "dump_started=$STAMP"
MSYS_NO_PATHCONV=1 docker run --rm -e PGCONNECT_TIMEOUT=10 $IMAGE pg_dump "$SOURCE_URL" --format=custom --no-owner --no-privileges > "$WORK/erp.dump"
echo "dump_bytes=$(wc -c < "$WORK/erp.dump")"
SHA=$(sha256sum "$WORK/erp.dump" | cut -d' ' -f1); echo "dump_sha256=$SHA"
counts "$SOURCE_URL" > "$WORK/source.txt"
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=restore-only -e POSTGRES_DB=restore --network none $IMAGE >/dev/null
for i in $(seq 1 30); do docker exec "$NAME" pg_isready -U postgres -d restore >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker exec -i "$NAME" pg_restore -U postgres -d restore --no-owner --no-privileges --exit-on-error < "$WORK/erp.dump"
for t in $TABLES; do printf '%s=' "$t"; docker exec "$NAME" psql -U postgres -d restore -Atc "SELECT count(*) FROM $t"; done > "$WORK/restored.txt"
if diff -u "$WORK/source.txt" "$WORK/restored.txt"; then echo "restore_counts=match"; else echo "restore_counts=MISMATCH"; exit 1; fi
paste -d' ' "$WORK/source.txt" | tr '\n' ' '; echo
docker exec "$NAME" psql -U postgres -d restore -Atc "SELECT count(*) FROM \"Journal\" j WHERE status='POSTED' AND (SELECT COALESCE(SUM(debit-credit),0) FROM \"JournalLine\" l WHERE l.\"journalId\"=j.id)<>0" | sed 's/^/restored_unbalanced_journals=/'
node -e '
const c=require("crypto"),fs=require("fs");const [src,dst]=process.argv.slice(1);
const key=c.createHash("sha256").update(process.env.BACKUP_KEY).digest();const iv=c.randomBytes(12);
const ci=c.createCipheriv("aes-256-gcm",key,iv);const body=Buffer.concat([ci.update(fs.readFileSync(src)),ci.final()]);
fs.writeFileSync(dst,Buffer.concat([iv,ci.getAuthTag(),body]),{mode:0o600});' "$WORK/erp.dump" "$BACKUP_DIR/enterprisex-$STAMP.dump.enc"
echo "encrypted_archive=$BACKUP_DIR/enterprisex-$STAMP.dump.enc (AES-256-GCM)"
echo "temporary_restore_container=removed"
