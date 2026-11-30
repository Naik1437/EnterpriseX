CREATE FUNCTION verify_financial_link() RETURNS trigger LANGUAGE plpgsql AS $$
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
    SELECT SUM(amount) INTO balance FROM "Payment" WHERE "invoiceId"=NEW."invoiceId";
    IF expected IS NULL OR balance > expected THEN RAISE EXCEPTION 'Payment exceeds invoice'; END IF;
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

CREATE CONSTRAINT TRIGGER "Invoice_financial_integrity" AFTER INSERT OR UPDATE OR DELETE ON "Invoice"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_financial_link();
CREATE CONSTRAINT TRIGGER "Payment_financial_integrity" AFTER INSERT OR UPDATE OR DELETE ON "Payment"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION verify_financial_link();

CREATE FUNCTION protect_posted_invoice_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM "Invoice" WHERE id=OLD."invoiceId" AND status='POSTED') THEN
      RAISE EXCEPTION 'Posted invoice lines are immutable';
    END IF;
  END IF;
  IF TG_OP<>'DELETE' AND EXISTS (SELECT 1 FROM "Invoice" WHERE id=NEW."invoiceId" AND status='POSTED') THEN
    RAISE EXCEPTION 'Posted invoice lines are immutable';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "InvoiceLine_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "InvoiceLine"
  FOR EACH ROW EXECUTE FUNCTION protect_posted_invoice_lines();

CREATE FUNCTION serialize_payment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('erp:' || NEW."organizationId"::text,0));
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Payment_serialize" BEFORE INSERT ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION serialize_payment();
