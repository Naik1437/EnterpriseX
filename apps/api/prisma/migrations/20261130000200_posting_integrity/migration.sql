CREATE UNIQUE INDEX "Invoice_one_purchase" ON "Invoice" ("organizationId","purchaseOrderId") WHERE "purchaseOrderId" IS NOT NULL;
CREATE UNIQUE INDEX "Invoice_one_sale" ON "Invoice" ("organizationId","salesOrderId") WHERE "salesOrderId" IS NOT NULL;
CREATE INDEX "AuditRecord_org_created" ON "AuditRecord" ("organizationId","createdAt" DESC);
CREATE INDEX "PurchaseOrder_scope_status" ON "PurchaseOrder" ("organizationId","branchId","departmentId","warehouseId","status");
CREATE INDEX "SalesOrder_scope_status" ON "SalesOrder" ("organizationId","branchId","departmentId","warehouseId","status");

CREATE FUNCTION check_journal_posting() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  period_exists boolean;
  debit_total numeric;
  credit_total numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.status = 'POSTED' THEN
      RAISE EXCEPTION 'Posted journal is immutable';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.status <> 'POSTED' THEN RETURN NEW; END IF;
  SELECT true INTO period_exists FROM "FinancialPeriod"
    WHERE id=NEW."periodId" AND "organizationId"=NEW."organizationId" AND NOT closed
      AND NEW."effectiveAt">="startsAt" AND NEW."effectiveAt"<"endsAt" FOR UPDATE;
  IF period_exists IS DISTINCT FROM true THEN RAISE EXCEPTION 'Period unavailable'; END IF;
  SELECT COALESCE(SUM(debit),0), COALESCE(SUM(credit),0) INTO debit_total, credit_total
    FROM "JournalLine" WHERE "journalId"=NEW.id;
  IF debit_total <= 0 OR debit_total <> credit_total THEN RAISE EXCEPTION 'Unbalanced journal'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Journal_posting_guard" BEFORE INSERT OR UPDATE OR DELETE ON "Journal"
  FOR EACH ROW EXECUTE FUNCTION check_journal_posting();

CREATE FUNCTION protect_posted_lines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM 1 FROM "Journal" WHERE id=OLD."journalId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "Journal" WHERE id=OLD."journalId" AND status='POSTED') THEN
      RAISE EXCEPTION 'Posted journal lines are immutable';
    END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM 1 FROM "Journal" WHERE id=NEW."journalId" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "Journal" WHERE id=NEW."journalId" AND status='POSTED') THEN
      RAISE EXCEPTION 'Posted journal lines are immutable';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER "JournalLine_posting_guard" BEFORE INSERT OR UPDATE OR DELETE ON "JournalLine"
  FOR EACH ROW EXECUTE FUNCTION protect_posted_lines();
