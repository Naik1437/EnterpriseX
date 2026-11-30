CREATE FUNCTION enforce_inventory_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  on_hand numeric;
  carrying_value numeric;
  delta_value numeric;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Stock ledger is immutable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('erp:' || NEW."organizationId"::text,0));
  SELECT COALESCE(SUM(quantity),0), COALESCE(SUM(COALESCE("extendedValue",ROUND(quantity*"unitCost",4))),0)
    INTO on_hand, carrying_value FROM "StockMovement"
    WHERE "organizationId"=NEW."organizationId" AND "warehouseId"=NEW."warehouseId" AND "productId"=NEW."productId";
  delta_value := COALESCE(NEW."extendedValue",ROUND(NEW.quantity*NEW."unitCost",4));
  IF on_hand + NEW.quantity < 0 OR carrying_value + delta_value < 0
    OR (on_hand + NEW.quantity = 0 AND carrying_value + delta_value <> 0) THEN
    RAISE EXCEPTION 'Invalid stock balance';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "StockMovement_ledger_guard" BEFORE INSERT OR UPDATE OR DELETE ON "StockMovement"
  FOR EACH ROW EXECUTE FUNCTION enforce_inventory_ledger();

CREATE FUNCTION enforce_period_ranges() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('erp:' || NEW."organizationId"::text,0));
  IF TG_OP = 'UPDATE' AND (OLD."startsAt",OLD."endsAt",OLD."organizationId") IS DISTINCT FROM (NEW."startsAt",NEW."endsAt",NEW."organizationId") THEN
    RAISE EXCEPTION 'Financial period bounds are immutable';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.closed AND NOT NEW.closed THEN RAISE EXCEPTION 'Cannot reopen period'; END IF;
  IF EXISTS (SELECT 1 FROM "FinancialPeriod" WHERE id<>NEW.id AND "organizationId"=NEW."organizationId"
     AND "startsAt"<NEW."endsAt" AND "endsAt">NEW."startsAt") THEN
    RAISE EXCEPTION 'Financial periods overlap';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "FinancialPeriod_range_guard" BEFORE INSERT OR UPDATE ON "FinancialPeriod"
  FOR EACH ROW EXECUTE FUNCTION enforce_period_ranges();
