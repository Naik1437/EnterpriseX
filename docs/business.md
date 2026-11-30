# ERP business workflows

## Purchase-to-pay

1. Procurement creates a priced draft using an active supplier, products and an authorized organizational scope.
2. Procurement submits the draft. A different user with delegated approval rights and a sufficient currency-specific limit approves or rejects it.
3. Warehouse posts the full goods receipt. Inventory is debited and goods received but not invoiced is credited in the same transaction as the receipt and stock movements.
4. Finance supplies the vendor invoice reference and declared total. The API compares received quantities with the order and compares the total with priced order lines. Posting debits GRNI and credits payables. One invoice is allowed per order.
5. Finance records payments up to the outstanding balance. Payments debit payables and credit cash.

## Order-to-cash

1. Sales creates a priced draft with a customer.
2. Warehouse fulfills it in full. The transaction checks on-hand quantity and removes moving weighted-average cost from inventory into cost of goods sold.
3. Finance posts the customer invoice, debiting receivables and crediting revenue.
4. Finance collects payment, debiting cash and crediting receivables.

Each transition and audit record commits together. Mutation requests require an Origin and an idempotency key. Identical retries with the same authorization snapshot return the original response. Reusing a key with changed input or authorization returns 409. Different keys cannot bypass constraints. PostgreSQL serializes mutations by organization. The stock ledger preserves the extended value of shipments at four decimal places and releases the exact remainder on final depletion.

Draft orders can be cancelled. Finance can reverse an uninvoiced receipt when sufficient stock and remaining value exist, or an uninvoiced fulfillment. Reversals append stock movements and journals, then cancel the source order. Posted manual journals may be reversed once into an open period. An invoiced return and payment reversal require a separate credit-note design.

Business restrictions for this edition include a single currency per organization, full receipts and shipments, one invoice per order, exact total matching, and partial payments up to the invoice balance. Tax calculation is available in the processing API. Invoice workflow uses zero tax until a tax policy is configured. Journal imports use the documented CSV layout.

## Reporting and scopes

Executive metrics use organization and grant-scoped counts and invoice sums from PostgreSQL. Express also reads stock value for authorized warehouse pools and passes the bounded aggregates to private FastAPI. Stock is fungible within a warehouse and stock value is withheld from a solely department-scoped grant. Finance branch users can see applicable invoices and payments. Organization-wide journals, administrative metrics and audit history require organization-wide grants. Shared supplier, product and customer reference lists are tenant-wide, with module-specific permissions.

## Integrations

Mailpit captures synthetic mail on the private Docker network. No external mail relay is configured. Invoice email uses a persistent PostgreSQL outbox and BullMQ. An ambiguous delivery failure becomes FAILED for operator review. Check Mailpit for the job ID before using the retry endpoint, since external acceptance and database confirmation cannot share a transaction. The vendor endpoint returns explicitly mocked availability for organization-owned vendor records. Invoice documents are restricted to small PDF attachments and served only after resource authorization. The database stores the attachments as private bytes. Use the invoice CSV export for extraction and journal CSV for import.

## ER diagram

```mermaid
erDiagram
  ORGANIZATION ||--o{ BRANCH : owns
  BRANCH ||--o{ DEPARTMENT : contains
  BRANCH ||--o{ WAREHOUSE : contains
  ORGANIZATION ||--o{ USER : employs
  USER ||--o{ GRANT : receives
  GRANT ||--o{ APPROVAL_LIMIT : limits
  VENDOR ||--o{ PURCHASE_ORDER : supplies
  PURCHASE_ORDER ||--|{ PURCHASE_LINE : contains
  PURCHASE_ORDER ||--o{ RECEIPT : receives
  RECEIPT ||--|{ RECEIPT_LINE : contains
  PRODUCT ||--o{ STOCK_MOVEMENT : moves
  WAREHOUSE ||--o{ STOCK_MOVEMENT : stores
  CUSTOMER ||--o{ SALES_ORDER : places
  SALES_ORDER ||--|{ SALES_LINE : contains
  PURCHASE_ORDER |o--o| INVOICE : payable
  SALES_ORDER |o--o| INVOICE : receivable
  INVOICE ||--o{ PAYMENT : settles
  INVOICE ||--o{ PRIVATE_DOCUMENT : attaches
  FINANCIAL_PERIOD ||--o{ JOURNAL : contains
  JOURNAL ||--|{ JOURNAL_LINE : posts
  ACCOUNT ||--o{ JOURNAL_LINE : classifies
```

## Request and data flow

```mermaid
sequenceDiagram
  participant U as Signed-in browser
  participant E as Express ERP
  participant P as PostgreSQL
  participant R as Redis and BullMQ
  participant F as FastAPI
  participant M as Mailpit
  U->>E: Scoped state transition and idempotency key
  E->>P: Tenant lock, validate and commit business effects
  E-->>U: Outcome and request ID
  E->>P: Aggregate permitted records
  E->>F: Authenticated analytics request
  F-->>E: Deterministic metrics
  P-->>R: Worker dispatches durable email outbox
  R->>M: Worker sends sandbox message
  R->>P: Record delivery outcome
```
