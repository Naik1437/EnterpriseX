ALTER TABLE "Invoice" ADD COLUMN "vendorReference" text, ADD COLUMN "vendorPartyId" uuid;
ALTER TABLE "Invoice" ADD FOREIGN KEY ("organizationId","vendorPartyId") REFERENCES "Vendor" ("organizationId",id);
CREATE UNIQUE INDEX "Invoice_vendor_reference" ON "Invoice" ("organizationId","vendorPartyId",lower("vendorReference"))
 WHERE "vendorReference" IS NOT NULL;
CREATE TABLE "FinancePolicy" (
 "organizationId" uuid PRIMARY KEY REFERENCES "Organization"(id),
 "taxRate" numeric(7,4) NOT NULL CHECK ("taxRate" BETWEEN 0 AND 100),
 "matchTolerance" numeric(20,4) NOT NULL CHECK ("matchTolerance" BETWEEN 0 AND 100)
);
CREATE TABLE "FinancialAdjustment" (
 id uuid PRIMARY KEY,
 "organizationId" uuid NOT NULL REFERENCES "Organization"(id),
 "invoiceId" uuid NOT NULL,
 "paymentId" uuid,
 kind text NOT NULL CHECK (kind IN ('CREDIT_NOTE','VOID','PAYMENT_REVERSAL')),
 reference text NOT NULL,
 reason text NOT NULL,
 amount numeric(20,4) NOT NULL CHECK(amount>0),
 "journalId" uuid NOT NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY ("organizationId","invoiceId") REFERENCES "Invoice"("organizationId",id),
 FOREIGN KEY ("organizationId","paymentId") REFERENCES "Payment"("organizationId",id),
 FOREIGN KEY ("organizationId","journalId") REFERENCES "Journal"("organizationId",id),
 UNIQUE ("organizationId",reference),
 CHECK ((kind='PAYMENT_REVERSAL') = ("paymentId" IS NOT NULL))
);
CREATE UNIQUE INDEX "FinancialAdjustment_payment_once" ON "FinancialAdjustment" ("paymentId") WHERE "paymentId" IS NOT NULL;
CREATE UNIQUE INDEX "FinancialAdjustment_invoice_once" ON "FinancialAdjustment" ("invoiceId") WHERE "paymentId" IS NULL;
CREATE TABLE "EmailDelivery" (
 "jobId" uuid PRIMARY KEY REFERENCES "BackgroundJob"(id),
 state text NOT NULL CHECK(state IN ('SENDING','DELIVERED','REJECTED','UNCERTAIN')),
 "providerId" text,
 "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION verify_financial_link() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  expected numeric;
  posted_amount numeric;
  balance numeric;
  journal_ref text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF TG_TABLE_NAME = 'Payment' THEN RAISE EXCEPTION 'Payment is immutable'; END IF;
    IF OLD.status = 'POSTED' THEN RAISE EXCEPTION 'Posted invoice is immutable'; END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF TG_TABLE_NAME = 'Invoice' THEN
    IF NEW.status <> 'POSTED' THEN RETURN NEW; END IF;
    SELECT COALESCE(SUM(ROUND(quantity*"unitPrice",4)+tax),0) INTO expected
      FROM "InvoiceLine" WHERE "invoiceId"=NEW.id AND "organizationId"=NEW."organizationId";
    IF expected <= 0 OR expected <> NEW.total THEN RAISE EXCEPTION 'Invoice total mismatch'; END IF;
    journal_ref := 'INV:' || NEW.id::text;
    posted_amount := NEW.total;
  ELSE
    SELECT total INTO expected FROM "Invoice" WHERE id=NEW."invoiceId"
      AND "organizationId"=NEW."organizationId" AND currency=NEW.currency AND status='POSTED';
    SELECT SUM(amount) INTO balance FROM "Payment" WHERE "invoiceId"=NEW."invoiceId" AND NOT EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."paymentId"="Payment".id);
    IF expected IS NULL OR balance > expected OR EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."invoiceId"=NEW."invoiceId" AND a."paymentId" IS NULL) THEN RAISE EXCEPTION 'Payment exceeds invoice'; END IF;
    journal_ref := 'PAY:' || NEW.id::text;
    posted_amount := NEW.amount;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "Journal" j JOIN "JournalLine" l ON l."journalId"=j.id
      WHERE j."organizationId"=NEW."organizationId" AND j.reference=journal_ref
        AND j.currency=NEW.currency AND j.status='POSTED'
      GROUP BY j.id HAVING SUM(l.debit)=posted_amount
  ) THEN RAISE EXCEPTION 'Matching posted journal required'; END IF;
  RETURN NEW;
END;
$$;
