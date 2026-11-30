\set ON_ERROR_STOP on
BEGIN;
DO $test$
DECLARE
  org_id uuid := gen_random_uuid();
  other_org_id uuid := gen_random_uuid();
  branch_id uuid := gen_random_uuid();
BEGIN
  INSERT INTO "Organization" ("id","code","name","currency")
    VALUES (org_id,'CHECK-A','Constraint check A','INR'),
           (other_org_id,'CHECK-B','Constraint check B','INR');
  INSERT INTO "Branch" ("id","organizationId","code","name")
    VALUES (branch_id,org_id,'HQ','Constraint check');
  BEGIN
    INSERT INTO "Warehouse" ("id","organizationId","branchId","code","name")
      VALUES (gen_random_uuid(),other_org_id,branch_id,'W','Invalid scope');
    RAISE EXCEPTION 'Cross-organization warehouse was accepted';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
  BEGIN
    INSERT INTO "FinancialPeriod" ("id","organizationId","code","startsAt","endsAt")
      VALUES (gen_random_uuid(),org_id,'INVALID','2026-02-01','2026-01-01');
    RAISE EXCEPTION 'Reversed financial period was accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
  IF 0.1000::numeric(20,4) + 0.2000::numeric(20,4) <> 0.3000 THEN
    RAISE EXCEPTION 'Numeric exactness check failed';
  END IF;
END
$test$;
ROLLBACK;
