# ERP incident runbook

Use the isolated synthetic stack. Start with the request ID from the HTTP response and filter Express logs for the matching status. Review the transaction source key, audit row and journal reference. Execute the read-only detector with `Get-Content scripts/incidents.sql -Raw | docker compose exec -T db psql -U erp -d erp`. Run `node --test scripts/erp.test.mjs` with the configured synthetic password.

| Incident | Detection and expected root cause | Safe recovery and regression |
|---|---|---|
| Ledger imbalance | Manual journal differs by one ten-thousandth. API rejects with UNBALANCED_JOURNAL and PostgreSQL also guards posted sums. | Correct source lines. Repost with a new key after reconciliation. The journal regression checks exact equality, reversal and closed periods. |
| Duplicate invoice | Replay the same key concurrently, then try a different key on the same order. The original pair shares one ID and the other attempt hits the unique source constraint. | Keep the original journal and invoice. Reconcile upstream retries against the original idempotency record. |
| Incorrect stock valuation | Compare the stock ledger extended value with the COGS journal. Capstone test receives six at 10.1250 and issues four for 40.5000. | Trace receipt and issue records before correcting. Use supported uninvoiced reversals where valid. Avoid updates to the immutable ledger. |
| Partial workflow completion | Competing fulfillments share six units and each requests four. The losing request stays draft with no issue journal. | Retry only after replenishment. If a posted action requires compensation, use a permitted new reversal transaction. |
| Inconsistent module data | Compare posted PO and receipt links, invoice journal link, and payment journal link. The detector flags missing links. | Freeze follow-on posting, identify the first missing link, and restore in an isolated database before any governed repair. |

For failed email, look for the job ID in worker logs and Mailpit before retrying. A provider timeout can have an ambiguous outcome. A closed period requires a new authorized period or a current-period reversal. Keep original records and use the audit trail to document repairs.

The isolated SQL fixture inserts a deliberately misvalued receipt movement and a posted purchase with a missing receipt, then proves both are detected and rolls back. Run it with `Get-Content scripts/incident-fixtures.sql -Raw | docker compose exec -T db psql -U erp -d erp`. Run the read-only detector afterward to confirm the restored stock and links. The API regressions cover unbalanced posting, duplicate invoices and competing fulfillment rollback.

## Drills

Run `scripts/incident-drills.sql` against an isolated database only. It injects each of the five incidents by bypassing triggers, proves detection, recovers, proves the detector is clean and checks the regression guard. Everything is rolled back. CI runs it on every build. See evidence/incident-drills.log.
