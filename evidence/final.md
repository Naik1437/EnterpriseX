# Final repair verification

Implementation revision `8e7cbf9` plus the browser selector and outage-test corrections in the final schema PR. The pinned Docker images were built locally. The final regression and coverage reports are adjacent to this file. The initial consolidated run is retained separately. It failed on a legacy expectation that every Mailpit outage allows a resend. The corrected suite verified that an ambiguous outage remains failed with exactly one attempt.

| Suite | Passed | Failed |
|---|---:|---:|
| Node foundation unit | 2 | 0 |
| Vitest and Supertest | 6 | 0 |
| Vitest and React Testing Library | 2 | 0 |
| PostgreSQL-backed HTTP | 8 | 0 |
| pytest and HTTPX | 6 | 0 |
| Playwright | 3 | 0 |
| Total | 27 | 0 |

API unit line coverage was 13.35 percent and web unit line coverage was 13.69 percent. Finance Python line coverage was 86 percent. The separate HTTP and browser tests exercised business code outside the unit instrumentation. ESLint and workspace type checks passed. npm audit reported zero vulnerabilities. Python dependency audit reported zero known vulnerabilities after pytest was upgraded from 8.4.2 to 9.0.3. The pattern-based secret scan passed and the assessment document and local environment file remained excluded.

PostgreSQL-backed HTTP capstone used `PO-ebfb1993-503`, `AP-ebfb1993-503`, `SO-ebfb1993-503`, and `AR-ebfb1993-503`. The purchase paid INR 60.7500. The sale collected INR 80.0000 and posted INR 40.5000 COGS. The browser independently completed both flows with synthetic suffix `d6718fa7-b86`.

The repair suite verified cross-organization, branch, department and warehouse authorization, approved access administration, case-insensitive vendor reference deduplication, exact configured tax with payable INR 11.8118, bank matching, an idempotent payment reversal, a credit note, an unpaid same-day void and webhook replay protection. The live FastAPI query reported 2.309 ms PostgreSQL execution and 42.5 ms HTTP time on the synthetic fixture. The sandbox vendor HTTP and email job also executed.

Nine migrations were applied and a repeat reported none pending. The incident SQL fixture rejected negative stock and mutations of posted records. It detected intentionally misvalued stock and missing receipt links before rolling back. The read-only incident queries returned zero rows afterward. The separate temporary restore matched counts of two organizations, 23 invoices, 98 journals and 29 movements. Archive SHA-256 was `39a99aa2734c5c8a3eb4f4017ff03702bcd0dae0ccaab4bd81c11797849f9e2b`.

The [private repository](https://github.com/Naik1437/EnterpriseX) and [schema PR](https://github.com/Naik1437/EnterpriseX/pull/1) are available to authorized readers. Hosted CI has no run evidence. Both Actions billing usage queries were inaccessible with the authenticated credential. GitHub returned 403 for private rulesets and main-branch protection. The Vercel CLI verified Hobby and no cloud resources were provisioned. Private external backend connectivity and free managed resource capacity remain unresolved. No additional service expenditure was incurred.

[Repair documentation](../docs/final-repairs.md) Â· [Assessment estimates](../docs/final-assessment.md)

## Published source

Schema PR #1 merged into main as `ad0b069` with no independent approval recorded. The release tag points to that tested snapshot. [Local-verification release](https://github.com/Naik1437/EnterpriseX/releases/tag/v0.4.0-local) · [CI workflow definition](https://github.com/Naik1437/EnterpriseX/blob/main/.github/workflows/ci.yml)
