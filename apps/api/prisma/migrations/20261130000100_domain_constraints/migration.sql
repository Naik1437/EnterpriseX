-- Prisma does not model CHECK constraints or NULLS NOT DISTINCT indexes.
ALTER TABLE "Grant" ADD CONSTRAINT "Grant_domain_check" CHECK (("departmentId" IS NULL AND "warehouseId" IS NULL) OR "branchId" IS NOT NULL);
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_domain_check" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "line" > 0);
ALTER TABLE "SalesLine" ADD CONSTRAINT "SalesLine_domain_check" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "line" > 0);
ALTER TABLE "ReceiptLine" ADD CONSTRAINT "ReceiptLine_domain_check" CHECK ("quantity" > 0);
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_domain_check" CHECK ("quantity" <> 0 AND "unitCost" >= 0);
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_domain_check" CHECK (num_nonnulls("purchaseOrderId", "salesOrderId") = 1 AND "total" >= 0);
ALTER TABLE "InvoiceLine" ADD CONSTRAINT "InvoiceLine_domain_check" CHECK ("quantity" > 0 AND "unitPrice" >= 0 AND "tax" >= 0 AND "line" > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_domain_check" CHECK ("amount" > 0);
ALTER TABLE "ApprovalLimit" ADD CONSTRAINT "ApprovalLimit_domain_check" CHECK ("amount" >= 0);
ALTER TABLE "FinancialPeriod" ADD CONSTRAINT "FinancialPeriod_domain_check" CHECK ("startsAt" < "endsAt");
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_domain_check" CHECK (("debit" > 0 AND "credit" = 0 OR "debit" = 0 AND "credit" > 0) AND "line" > 0);
ALTER TABLE "BackgroundJob" ADD CONSTRAINT "BackgroundJob_domain_check" CHECK ("attempts" >= 0);
CREATE UNIQUE INDEX "Grant_unique_scope" ON "Grant"
  ("organizationId", "userId", "role", "branchId", "departmentId", "warehouseId") NULLS NOT DISTINCT;
CREATE UNIQUE INDEX "RefreshSession_current_family" ON "RefreshSession" ("familyId")
  WHERE "usedAt" IS NULL AND "revokedAt" IS NULL;
CREATE UNIQUE INDEX "Department_branch_identity" ON "Department" ("organizationId", "branchId", "id");
CREATE UNIQUE INDEX "Warehouse_branch_identity" ON "Warehouse" ("organizationId", "branchId", "id");
ALTER TABLE "Grant" ADD CONSTRAINT "Grant_departmentId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "departmentId") REFERENCES "Department" ("organizationId", "branchId", "id");
ALTER TABLE "Grant" ADD CONSTRAINT "Grant_warehouseId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "warehouseId") REFERENCES "Warehouse" ("organizationId", "branchId", "id");
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_departmentId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "departmentId") REFERENCES "Department" ("organizationId", "branchId", "id");
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_warehouseId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "warehouseId") REFERENCES "Warehouse" ("organizationId", "branchId", "id");
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_departmentId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "departmentId") REFERENCES "Department" ("organizationId", "branchId", "id");
ALTER TABLE "SalesOrder" ADD CONSTRAINT "SalesOrder_warehouseId_branch_scope" FOREIGN KEY ("organizationId", "branchId", "warehouseId") REFERENCES "Warehouse" ("organizationId", "branchId", "id");
