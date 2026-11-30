# Evidence-based assessment estimate

> This is the pre-gap-closure estimate for `f26ca12`. It is superseded by the independent audit at [evidence/final-independent-audit.md](../evidence/final-independent-audit.md), which scores the later implementation and verified evidence.

This is a conservative local self-assessment of the submitted implementation. It applies the handbook's five scoring dimensions and discounts incomplete verification and missing hosted or human evidence. It is an estimate for review.

| Assessment | Function /30 | Architecture /25 | Quality /15 | Testing /15 | Docs and demo /15 | Estimated /100 | Evidence and deductions |
|---|---:|---:|---:|---:|---:|---:|---|
| A01 | 26 | 20 | 12 | 12 | 11 | 81 | Both browser workflows passed. Some administrative operations are API-only. |
| A02 | 27 | 22 | 12 | 12 | 11 | 84 | Scoped live APIs passed. The workflow controller still shares purchase and sales orchestration. |
| A03 | 28 | 23 | 12 | 13 | 11 | 87 | Nine migrations, integrity guards and restore verified. Several auxiliary tables are SQL-managed. |
| A04 | 27 | 21 | 12 | 13 | 11 | 84 | Cross-tenant, branch, department and warehouse denials passed. Access and approval-limit updates were audited. |
| A05 | 25 | 21 | 12 | 12 | 11 | 81 | Exact tax, journal processing, bank matching and deterministic exports were tested. |
| A06 | 26 | 22 | 12 | 12 | 11 | 83 | FastAPI queried scoped PostgreSQL data. Benchmark is synthetic and ageing uses posting dates. |
| A07 | 28 | 23 | 12 | 13 | 12 | 88 | Both full workflows, invoice credits and voids, payment reversal and rollback were tested. Inventory returns and bank correction remain separate. |
| A08 | 25 | 21 | 12 | 12 | 11 | 81 | Private PDF, authenticated vendor HTTP, signed webhook and ambiguous email safety were tested. Vendor and email are sandbox integrations. |
| A09 | 28 | 23 | 12 | 12 | 11 | 86 | Pinned private Compose topology and persistent restore were verified. Staging configuration was parsed. |
| A10 | 20 | 19 | 12 | 7 | 10 | 68 | Private repository, genuine schema PR and release. Private branch protection and independent approval remain unavailable. |
| A11 | 16 | 20 | 11 | 8 | 10 | 65 | Gated pipeline and equivalent local checks exist. Hosted runner evidence is absent. |
| A12 | 25 | 22 | 12 | 12 | 11 | 82 | All required test stacks ran. API and web unit coverage remain limited. |
| A13 | 22 | 19 | 11 | 9 | 11 | 72 | 66 matching paths and Postman requests with runtime input schemas for critical writes. Exhaustive response-contract testing remains open. |
| A14 | 11 | 17 | 10 | 8 | 10 | 56 | TLS and staging configs and local restore were verified. Hosted HTTPS, private DB connectivity and alerts are open. |
| A15 | 23 | 19 | 12 | 11 | 11 | 76 | Five incident scenarios have regression or rollback fixtures and a runbook. Independent live demonstration remains open. |

Estimated total **1,174 / 1,500 (78.3 percent)**. See the [raw regression log](../evidence/final-regression.log), [final verification](../evidence/final.md), [repair guide](final-repairs.md) and [traceability matrix](../EnterpriseX_Requirement_Traceability_Matrix.md). Hosted deployment, hosted CI, access for the evaluator and independent human review remain external gates.
