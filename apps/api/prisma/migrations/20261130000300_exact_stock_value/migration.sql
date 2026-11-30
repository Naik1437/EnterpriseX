ALTER TABLE "StockMovement" ADD COLUMN "extendedValue" DECIMAL(30,4);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_value_sign"
  CHECK ("extendedValue" IS NULL OR "extendedValue" = 0 OR sign("extendedValue") = sign(quantity));
