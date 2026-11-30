\set ON_ERROR_STOP on
BEGIN;
DO $scenario$
DECLARE
  org_id uuid;
  branch_id uuid;
  warehouse_id uuid;
  department_id uuid;
  vendor_id uuid;
  product_id uuid;
  journal_id uuid;
  posted_invoice uuid;
  receipt_movement "StockMovement"%ROWTYPE;
  draft_id uuid := gen_random_uuid();
BEGIN
  SELECT id INTO STRICT org_id FROM "Organization" WHERE code='DEMO';
  SELECT id INTO STRICT branch_id FROM "Branch" WHERE "organizationId"=org_id AND code='HQ';
  SELECT id INTO STRICT warehouse_id FROM "Warehouse" WHERE "branchId"=branch_id AND code='OPS';
  SELECT id INTO STRICT department_id FROM "Department" WHERE "branchId"=branch_id AND code='OPS';
  SELECT id INTO STRICT vendor_id FROM "Vendor" WHERE "organizationId"=org_id AND code='SUP-01';
  SELECT id INTO STRICT product_id FROM "Product" WHERE "organizationId"=org_id AND sku='DEMO-01';
  BEGIN
    INSERT INTO "StockMovement" (id,"organizationId","warehouseId","productId",quantity,"unitCost","sourceKey")
      VALUES (gen_random_uuid(),org_id,warehouse_id,product_id,1,1,'INCIDENT-PRELIMINARY');
    INSERT INTO "StockMovement" (id,"organizationId","warehouseId","productId",quantity,"unitCost","sourceKey")
      VALUES (gen_random_uuid(),org_id,warehouse_id,product_id,-999999,1,'INCIDENT-NEGATIVE');
    RAISE EXCEPTION 'Stock guard did not reject fixture';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invalid stock balance' THEN RAISE; END IF;
  END;
  IF EXISTS (SELECT 1 FROM "StockMovement" WHERE "organizationId"=org_id AND "sourceKey"='INCIDENT-PRELIMINARY') THEN
    RAISE EXCEPTION 'Earlier stock write survived subtransaction rollback';
  END IF;
  SELECT id INTO journal_id FROM "Journal" WHERE "organizationId"=org_id AND status='POSTED' LIMIT 1;
  IF journal_id IS NULL THEN RAISE EXCEPTION 'Run the workflow fixture first'; END IF;
  BEGIN
    UPDATE "JournalLine" SET debit=debit+1 WHERE "journalId"=journal_id AND debit>0;
    RAISE EXCEPTION 'Posted line guard did not reject fixture';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Posted journal lines are immutable' THEN RAISE; END IF;
  END;
  SELECT id INTO posted_invoice FROM "Invoice" WHERE "organizationId"=org_id AND status='POSTED' LIMIT 1;
  BEGIN
    INSERT INTO "InvoiceLine" (id,"organizationId","invoiceId","productId",line,quantity,"unitPrice",tax)
      VALUES (gen_random_uuid(),org_id,posted_invoice,product_id,999,1,1,0);
    RAISE EXCEPTION 'Posted invoice guard did not reject fixture';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Posted invoice lines are immutable' THEN RAISE; END IF;
  END;
  SELECT * INTO STRICT receipt_movement FROM "StockMovement"
    WHERE "organizationId"=org_id AND "receiptLineId" IS NOT NULL LIMIT 1;
  INSERT INTO "StockMovement" (id,"organizationId","warehouseId","productId","receiptLineId",quantity,"unitCost","extendedValue","sourceKey")
    VALUES (gen_random_uuid(),org_id,receipt_movement."warehouseId",receipt_movement."productId",
      receipt_movement."receiptLineId",receipt_movement.quantity,receipt_movement."unitCost",999999,'INCIDENT-VALUATION');
  IF NOT EXISTS (SELECT 1 FROM "StockMovement" m JOIN "ReceiptLine" r ON r.id=m."receiptLineId"
    JOIN "PurchaseLine" p ON p.id=r."purchaseLineId"
    WHERE m."sourceKey"='INCIDENT-VALUATION'
    AND COALESCE(m."extendedValue",ROUND(m.quantity*m."unitCost",4))<>ROUND(r.quantity*p."unitPrice",4)) THEN
    RAISE EXCEPTION 'Misvaluation detector failed';
  END IF;
  INSERT INTO "PurchaseOrder" (id,"organizationId","branchId","departmentId","warehouseId","vendorId",number,currency,status)
    VALUES (draft_id,org_id,branch_id,department_id,warehouse_id,vendor_id,'INCIDENT-MISSING-RECEIPT','INR','POSTED');
  IF NOT EXISTS (SELECT 1 FROM "PurchaseOrder" o LEFT JOIN "Receipt" r ON r."orderId"=o.id
                 WHERE o.id=draft_id AND o.status='POSTED' AND r.id IS NULL) THEN
    RAISE EXCEPTION 'Missing receipt detector failed';
  END IF;
  RAISE NOTICE 'Negative stock rejected; posted journal/invoice lines immutable; misvaluation and inconsistent fixtures detected';
END;
$scenario$;
ROLLBACK;

