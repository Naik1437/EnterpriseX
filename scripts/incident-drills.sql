-- Five production-style incident drills for an ISOLATED local or CI database only.
-- Each drill injects the fault by bypassing triggers (session_replication_role=replica, superuser only),
-- proves the detector finds it, applies the recovery, proves the detector is clean, then re-enables the
-- guards and proves the same fault is now rejected (regression). Everything is rolled back at the end.
\set ON_ERROR_STOP on
BEGIN;
DO $drills$
DECLARE
  org uuid; journal uuid; account uuid; line_id uuid := gen_random_uuid(); movement "StockMovement"%ROWTYPE;
  invoice "Invoice"%ROWTYPE; order_id uuid; purchase "PurchaseOrder"%ROWTYPE; bad_invoice uuid := gen_random_uuid();
  found int;
BEGIN
  SELECT id INTO STRICT org FROM "Organization" WHERE code='DEMO';

  -- 1. Ledger imbalance
  SELECT j.id INTO STRICT journal FROM "Journal" j WHERE j."organizationId"=org AND j.status='POSTED' ORDER BY j.id LIMIT 1;
  SELECT "accountId" INTO STRICT account FROM "JournalLine" WHERE "journalId"=journal LIMIT 1;
  SET LOCAL session_replication_role = replica;
  INSERT INTO "JournalLine" (id,"organizationId","journalId","accountId",line,debit,credit) VALUES (line_id,org,journal,account,900,1,0);
  SELECT count(*) INTO found FROM "Journal" j WHERE j.status='POSTED' AND
    (SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) FROM "JournalLine" l WHERE l."journalId"=j.id)<>0;
  IF found = 0 THEN RAISE EXCEPTION 'drill 1: imbalance not detected'; END IF;
  RAISE NOTICE 'drill 1 ledger imbalance: detected % unbalanced posted journal(s)', found;
  DELETE FROM "JournalLine" WHERE id=line_id;
  SET LOCAL session_replication_role = origin;
  SELECT count(*) INTO found FROM "Journal" j WHERE j.status='POSTED' AND
    (SELECT COALESCE(SUM(debit),0)-COALESCE(SUM(credit),0) FROM "JournalLine" l WHERE l."journalId"=j.id)<>0;
  IF found <> 0 THEN RAISE EXCEPTION 'drill 1: recovery incomplete'; END IF;
  BEGIN
    INSERT INTO "JournalLine" (id,"organizationId","journalId","accountId",line,debit,credit) VALUES (gen_random_uuid(),org,journal,account,901,1,0);
    RAISE EXCEPTION 'drill 1: guard missing';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Posted journal lines are immutable' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'drill 1 recovered: detector clean; regression guard rejected a line on a posted journal';

  -- 2. Duplicate invoice posting
  SELECT * INTO STRICT invoice FROM "Invoice" WHERE "organizationId"=org AND status='POSTED' AND "purchaseOrderId" IS NOT NULL ORDER BY id LIMIT 1;
  SET LOCAL session_replication_role = replica;
  BEGIN
    INSERT INTO "Invoice" (id,"organizationId","purchaseOrderId",status,total,number,currency,"vendorPartyId","vendorReference")
      VALUES (gen_random_uuid(),org,invoice."purchaseOrderId",'POSTED',invoice.total,invoice.number||'-DUP',invoice.currency,invoice."vendorPartyId",invoice."vendorReference");
    RAISE EXCEPTION 'drill 2: duplicate accepted';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'drill 2 duplicate invoice: rejected by unique index even with triggers bypassed (%)', SQLERRM;
  END;
  SET LOCAL session_replication_role = origin;
  SELECT count(*) INTO found FROM (SELECT "purchaseOrderId" FROM "Invoice" WHERE "purchaseOrderId" IS NOT NULL
    GROUP BY "organizationId","purchaseOrderId" HAVING count(*)>1) d;
  IF found <> 0 THEN RAISE EXCEPTION 'drill 2: duplicate invoices present'; END IF;
  RAISE NOTICE 'drill 2 recovered: duplicate detector reports 0 orders with more than one invoice';

  -- 3. Incorrect stock valuation
  SELECT * INTO STRICT movement FROM "StockMovement" WHERE "organizationId"=org AND "receiptLineId" IS NOT NULL ORDER BY id LIMIT 1;
  SET LOCAL session_replication_role = replica;
  UPDATE "StockMovement" SET "extendedValue"=999999 WHERE id=movement.id;
  SELECT count(*) INTO found FROM "StockMovement" m JOIN "ReceiptLine" r ON r.id=m."receiptLineId" JOIN "PurchaseLine" p ON p.id=r."purchaseLineId"
    WHERE COALESCE(m."extendedValue",ROUND(m.quantity*m."unitCost",4))<>ROUND(r.quantity*p."unitPrice",4);
  IF found = 0 THEN RAISE EXCEPTION 'drill 3: misvaluation not detected'; END IF;
  RAISE NOTICE 'drill 3 stock valuation: detected % receipt movement(s) valued away from the purchase price', found;
  UPDATE "StockMovement" SET "extendedValue"=movement."extendedValue" WHERE id=movement.id;
  SET LOCAL session_replication_role = origin;
  SELECT count(*) INTO found FROM "StockMovement" m JOIN "ReceiptLine" r ON r.id=m."receiptLineId" JOIN "PurchaseLine" p ON p.id=r."purchaseLineId"
    WHERE COALESCE(m."extendedValue",ROUND(m.quantity*m."unitCost",4))<>ROUND(r.quantity*p."unitPrice",4);
  IF found <> 0 THEN RAISE EXCEPTION 'drill 3: recovery incomplete'; END IF;
  BEGIN
    UPDATE "StockMovement" SET "extendedValue"=999999 WHERE id=movement.id;
    RAISE EXCEPTION 'drill 3: guard missing';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Stock ledger is immutable' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'drill 3 recovered: valuation detector clean; regression guard rejected a stock ledger rewrite';

  -- 4. Partial workflow completion (order posted without its goods receipt)
  SELECT * INTO STRICT purchase FROM "PurchaseOrder" WHERE "organizationId"=org ORDER BY id LIMIT 1;
  order_id := gen_random_uuid();
  INSERT INTO "PurchaseOrder" (id,"organizationId","branchId","departmentId","warehouseId","vendorId",number,currency,status)
    VALUES (order_id,org,purchase."branchId",purchase."departmentId",purchase."warehouseId",purchase."vendorId",'DRILL-PARTIAL',purchase.currency,'POSTED');
  SELECT count(*) INTO found FROM "PurchaseOrder" o LEFT JOIN "Receipt" r ON r."orderId"=o.id WHERE o.status='POSTED' AND r.id IS NULL;
  IF found = 0 THEN RAISE EXCEPTION 'drill 4: partial workflow not detected'; END IF;
  RAISE NOTICE 'drill 4 partial workflow: detected % posted order(s) without a receipt', found;
  UPDATE "PurchaseOrder" SET status='APPROVED' WHERE id=order_id;
  SELECT count(*) INTO found FROM "PurchaseOrder" o LEFT JOIN "Receipt" r ON r."orderId"=o.id WHERE o.status='POSTED' AND r.id IS NULL;
  IF found <> 0 THEN RAISE EXCEPTION 'drill 4: recovery incomplete'; END IF;
  RAISE NOTICE 'drill 4 recovered: order returned to APPROVED so receipt can be redone; regression covered by API atomic receive (scripts/erp.test.mjs)';

  -- 5. Inconsistent module data (posted invoice without its accounting journal)
  SET LOCAL session_replication_role = replica;
  INSERT INTO "Invoice" (id,"organizationId","salesOrderId",status,total,number,currency)
    SELECT bad_invoice,org,s.id,'POSTED',1,'DRILL-NOJOURNAL',s.currency FROM "SalesOrder" s
    WHERE s."organizationId"=org AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."salesOrderId"=s.id) LIMIT 1;
  GET DIAGNOSTICS found = ROW_COUNT;
  IF found = 0 THEN
    INSERT INTO "SalesOrder" (id,"organizationId","branchId","departmentId","warehouseId","customerId",number,currency,status)
      SELECT gen_random_uuid(),org,purchase."branchId",purchase."departmentId",purchase."warehouseId",c.id,'DRILL-SO',purchase.currency,'POSTED'
      FROM "Customer" c WHERE c."organizationId"=org LIMIT 1 RETURNING id INTO order_id;
    INSERT INTO "Invoice" (id,"organizationId","salesOrderId",status,total,number,currency) VALUES (bad_invoice,org,order_id,'POSTED',1,'DRILL-NOJOURNAL',purchase.currency);
  END IF;
  SELECT count(*) INTO found FROM "Invoice" i LEFT JOIN "Journal" j ON j."organizationId"=i."organizationId" AND j.reference='INV:'||i.id::text
    WHERE i.status='POSTED' AND j.id IS NULL;
  IF found = 0 THEN RAISE EXCEPTION 'drill 5: inconsistency not detected'; END IF;
  RAISE NOTICE 'drill 5 inconsistent modules: detected % posted invoice(s) with no journal', found;
  DELETE FROM "Invoice" WHERE id=bad_invoice;
  SET LOCAL session_replication_role = origin;
  SELECT count(*) INTO found FROM "Invoice" i LEFT JOIN "Journal" j ON j."organizationId"=i."organizationId" AND j.reference='INV:'||i.id::text
    WHERE i.status='POSTED' AND j.id IS NULL;
  IF found <> 0 THEN RAISE EXCEPTION 'drill 5: recovery incomplete'; END IF;
  RAISE NOTICE 'drill 5 recovered: detector clean; deferred integrity trigger rejection is shown below';
END;
$drills$;
-- Regression for drill 5: the deferred constraint trigger rejects a journal-less posted invoice at commit time.
SAVEPOINT drill5;
DO $regress$
DECLARE org uuid; sale uuid;
BEGIN
  SELECT id INTO STRICT org FROM "Organization" WHERE code='DEMO';
  SELECT s.id INTO sale FROM "SalesOrder" s WHERE s."organizationId"=org AND NOT EXISTS (SELECT 1 FROM "Invoice" i WHERE i."salesOrderId"=s.id) LIMIT 1;
  IF sale IS NULL THEN RAISE NOTICE 'drill 5 regression skipped: no uninvoiced sale'; RETURN; END IF;
  INSERT INTO "Invoice" (id,"organizationId","salesOrderId",status,total,number,currency) VALUES (gen_random_uuid(),org,sale,'POSTED',1,'DRILL-REGRESS','INR');
  BEGIN
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'drill 5: deferred guard missing';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'drill 5: deferred guard missing' THEN RAISE; END IF;
    RAISE NOTICE 'drill 5 regression guard rejected journal-less posted invoice (%)', SQLERRM;
  END;
END;
$regress$;
ROLLBACK TO SAVEPOINT drill5;
ROLLBACK;
