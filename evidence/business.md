# Message 2 local verification

Implementation commit `0c1e6f6`. The consolidated Windows run executed `scripts/verify.ps1` against the dedicated EnterpriseX Docker project after a production image build, migration and synthetic seed. It exited 0.

| Suite | Passed | Failed |
|---|---:|---:|
| Existing Node foundation unit tests | 2 | 0 |
| Vitest and Supertest contracts and money | 4 | 0 |
| Vitest and React Testing Library | 2 | 0 |
| Database-backed HTTP stack and ERP | 5 | 0 |
| pytest and HTTPX | 5 | 0 |
| Playwright with a mobile viewport | 1 | 0 |
| Total | 19 | 0 |

TypeScript and the Next.js production build passed. npm audit across the npm dependency tree reported zero vulnerabilities. pytest emitted the existing Starlette TestClient deprecation warning. The 500-line deterministic export pair took 0.0206 seconds in this run. OpenAPI and Postman each contained 56 operations or requests, and the contract smoke check found both vendor methods.

## Posted capstone records

| Step | Observed result |
|---|---|
| Purchase and receipt | `PO-eea2a108-1ad` received six units at 10.1250 each |
| Accounts payable | `AP-eea2a108-1ad` posted 60.7500 INR and was paid in full |
| Sale and inventory | `SO-eea2a108-1ad` issued four units and posted 40.5000 INR COGS |
| Accounts receivable | `AR-eea2a108-1ad` posted 80.0000 INR and was collected in full |
| Inventory remainder | Two units at 20.2500 INR immediately after the winning fulfillment |
| Concurrency and replay | One fulfillment won and one remained draft without an issue journal. Two identical concurrent invoice requests returned one invoice ID. A changed request and a different-key duplicate were rejected |
| Authorization | Self-approval, an over-limit approval, an unauthorized invoice read and a warehouse document download were denied |
| Finance and rollback | Incorrect invoice total, overpayment, unbalanced manual journal, closed-period journal and repeat reversal were rejected. One uninvoiced shipment reversal posted a balancing journal |
| Integrations | Private PDF round-tripped, CSV invoice export and journal import passed, vendor mock was explicitly identified, and a Mailpit outage produced FAILED followed by an authorized successful retry |

Seven migrations are applied. Repeat deployment reported no pending migrations. The rollback-protected SQL fixture rejected negative stock and attempts to change posted journals or add lines to a posted invoice. The earlier stock write in the failing subtransaction was absent afterward. An inconsistent purchase fixture was detected and rolled back. The read-only detector reported zero ledger, stock and link anomalies afterward.

PostgreSQL restored the archive into a disposable separate database and matched counts of 1 organization, 6 invoices, 28 journals and 8 movements. The validation archive SHA-256 was `f57ff40b10fc26b8f516825a057633ddfc8e91700831771525a8667e672fd1bd`. The temporary database and archive were removed by the script.

The final baseline had healthy web, API, FastAPI, PostgreSQL, Redis and Mailpit. The worker completed a real BullMQ ping and the email jobs. The proxy health and API readiness responded. The migration service exited 0. The backend network reported internal mode and the diagnostic finance binding was withdrawn. The production Compose overlay parsed successfully.

## Evidence limits

Playwright exercised the warehouse workspace, product filter and logout. Other role workflows were exercised via the HTTP integration suite. No browser recording, hosted CI, cloud deployment, branch protection, human review or cloud HTTPS evidence was collected. The production TLS config requires an operator certificate. The scope of the dependency scan was npm. See [business limitations](../docs/business.md) and [incident runbook](../docs/incidents.md).

The manager approval queue received an accessible label in a follow-up. The production web image rebuilt and returned healthy. A targeted Playwright rerun passed 2 of 2 cases, covering the warehouse mobile test and the added manager approval workspace test.
