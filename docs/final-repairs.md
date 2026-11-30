# Final repair guide

## Financial operations

Use an independent JWT signing secret, Finance service key, Mailpit password, vendor webhook secret and database credential. Keep both environment files out of Git. The API refuses missing required configuration and duplicate service credential values. Compose requires these values before starting.

Finance can issue a credit note against an unpaid posted invoice, void a same-day invoice with no payment history, or reverse a payment. These operations append immutable adjustments and balanced journals in the current open financial period. A credit note changes the financial balance. An inventory movement requires its own workflow. A reconciled payment requires a bank correction procedure before reversal. Each source adjustment can post once, and a replay with the same key returns the recorded result.

An organization-wide finance grant can configure the tax percentage and absolute purchase invoice match tolerance. Invoices round line net and line tax separately to four decimal places. Purchase invoices post recoverable input tax and sales invoices post output tax payable. Purchase matching compares the declared total with the computed total and records the variance. The booked total follows the configured tax calculation. Vendor references are unique by organization and supplier, ignoring case.

Bank reconciliation compares the signed statement amount and date with the posted cash line for a payment reference. A bank reference and its matching payment can each be linked once. The API reports unmatched or inconsistent lines and ignores reversed payments.

## Processing and analytics

FastAPI queries scoped PostgreSQL data in a read-only transaction with a statement deadline. Express authenticates the user and supplies the permitted branch, department and warehouse scopes. FastAPI authenticates Express with the dedicated service key.

AP and AR age from the invoice posting date. The report uses outstanding amounts after unreversed payments and excludes credited and voided invoices. Inventory turnover divides 30-day issued cost, net of fulfillment reversals, by mean opening and closing stock value. Procurement cycle time averages hours from creation to goods receipt for posted purchases. Sales gross uses invoices posted in the trailing 30 days. Stock value is withheld from department-only scopes. The benchmark uses actual synthetic rows and reports its observed query and HTTP timing.

## Integrations and operations

The vendor mock is an authenticated HTTP call to a private sandbox route. GET retries are bounded and use exponential delays and timeouts. Incoming webhook signatures cover the timestamp, a period separator and the raw request body. Exact replays return the prior outcome. Changed content using the same event ID is rejected, and only vendor IDs belonging to the signed organization are accepted.

Email delivery records persist independently of the Redis queue. A confirmed rejection can be retried by an authorized user. Accepted responses record the provider outcome. A stalled attempt, ambiguous network error, or uncertain provider response requires investigation in Mailpit. Automatic backoff applies to explicit throttling responses only.

Compose image references pin published digests. Use the staging overlay with a distinct project name and environment file. Its loopback ports are 13008, 14008 and 18089. The production overlay requires a certificate and secure cookies. GitHub CI gates jobs on the ERP_HOSTED_CI repository variable. Keep it unset until included Actions capacity is verified.

## Deployment gate

Vercel CLI 68.0.0 confirmed the existing account is on Hobby. The official plan supports personal non-commercial use. Public information and the account dashboard show different Daemon CPU figures, and independently verified available memory and free storage capacity remain open. The assessment requires private database connectivity. Vercel lists Secure Compute as an Enterprise feature. A public PostgreSQL endpoint protected by TLS leaves that criterion open. This release uses the reproducible Docker baseline. [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) · [Vercel pricing and private connectivity](https://vercel.com/pricing)

GitHub returned HTTP 403 with an upgrade-or-public requirement for private repository rulesets. Both legacy and current billing usage endpoints returned HTTP 404 with the current credential. Host runners stay gated under the zero-expenditure requirement. Source visibility remains private pending evaluator access. Use the local evidence log for the verified revision.

## Assessment references

| Assessment | Changes and verification target |
|---|---|
| A01 | Compensation, invoice attachment, vendor reference and database-backed reports in the workspace. Playwright exercises both business journeys |
| A02 | Versioned workflow, administration, webhook, reconciliation and reporting routes |
| A03 | Additive migration constraints for compensation, vendor references, bank matches and durable event tracking |
| A04 | Tenant role grants and approval-limit administration with audit records. Synthetic tests exercise four resource boundaries |
| A05 | Decimal tax policy, bank matching and deterministic finance exports |
| A06 | Scoped PostgreSQL analytics in FastAPI with an EXPLAIN ANALYZE benchmark |
| A07 | Payment reversals, credit notes and same-day voids with open-period checks |
| A08 | Authenticated vendor HTTP, signed webhook, private PDFs and durable email review |
| A09 | Digest-pinned images, persistent Compose baseline and staging overlay |
| A10 | Private source repository, schema-change PR and release process |
| A11 | Gated workflow jobs for lint, test, security, build, integration and deployment config |
| A12 | Browser purchasing and sales journeys, cross-tenant regression and focused finance and webhook tests |
| A13 | OpenAPI input schemas generated from runtime Zod definitions for critical operations, plus Postman |
| A14 | Docker restore, private network, staging and TLS configuration. Hosted infrastructure remains gated |
| A15 | [Incident commands, detection and recovery](incidents.md) |

## New data links

```mermaid
erDiagram
  INVOICE ||--o{ FINANCIAL_ADJUSTMENT : compensates
  PAYMENT |o--o| FINANCIAL_ADJUSTMENT : reverses
  JOURNAL ||--o| FINANCIAL_ADJUSTMENT : posts
  PAYMENT ||--o| BANK_MATCH : reconciles
  ORGANIZATION ||--o| FINANCE_POLICY : configures
  VENDOR ||--o{ VENDOR_WEBHOOK_EVENT : sends
  BACKGROUND_JOB ||--o| EMAIL_DELIVERY : tracks
```

```mermaid
sequenceDiagram
  participant E as Express
  participant F as FastAPI
  participant P as PostgreSQL
  E->>E: Resolve authorized scopes
  E->>F: Private authenticated report request
  F->>P: Read-only tenant and scope query
  P-->>F: Consolidated metrics
  F-->>E: Exact decimal values
  E->>F: Parse accounting CSV before tenant lock
  F-->>E: Validated entries
  E->>P: Reauthorize and post atomically
```
