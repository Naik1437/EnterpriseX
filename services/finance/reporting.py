import os
from typing import Annotated
from uuid import UUID

import psycopg
from fastapi import HTTPException
from psycopg.types.json import Jsonb
from pydantic import Field

from processing import StrictModel, router


class Scope(StrictModel):
    branch_id: UUID | None = None
    department_id: UUID | None = None
    warehouse_id: UUID | None = None


class ReportRequest(StrictModel):
    organization_id: UUID
    scopes: Annotated[list[Scope], Field(min_length=1, max_length=100)]


REPORT = """
WITH scopes AS (
 SELECT * FROM jsonb_to_recordset(%(scopes)s) AS s(branch_id uuid,department_id uuid,warehouse_id uuid)
), po AS (
 SELECT o.* FROM "PurchaseOrder" o WHERE o."organizationId"=%(org)s AND EXISTS (
 SELECT 1 FROM scopes s WHERE (s.branch_id IS NULL OR s.branch_id=o."branchId")
  AND (s.department_id IS NULL OR s.department_id=o."departmentId")
  AND (s.warehouse_id IS NULL OR s.warehouse_id=o."warehouseId"))
), so AS (
 SELECT o.* FROM "SalesOrder" o WHERE o."organizationId"=%(org)s AND EXISTS (
 SELECT 1 FROM scopes s WHERE (s.branch_id IS NULL OR s.branch_id=o."branchId")
  AND (s.department_id IS NULL OR s.department_id=o."departmentId")
  AND (s.warehouse_id IS NULL OR s.warehouse_id=o."warehouseId"))
), visible_invoices AS (
 SELECT i.*, j."effectiveAt" AS posted FROM "Invoice" i
 JOIN "Journal" j ON j."organizationId"=i."organizationId" AND j.reference='INV:'||i.id
 WHERE i."organizationId"=%(org)s AND i.status='POSTED'
 AND (i."purchaseOrderId" IN (SELECT id FROM po) OR i."salesOrderId" IN (SELECT id FROM so))
 AND NOT EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."invoiceId"=i.id AND a."paymentId" IS NULL)
), payments AS (
 SELECT p."invoiceId",SUM(p.amount) AS paid FROM "Payment" p JOIN visible_invoices i ON i.id=p."invoiceId"
 WHERE NOT EXISTS (SELECT 1 FROM "FinancialAdjustment" a WHERE a."paymentId"=p.id)
 GROUP BY p."invoiceId"
), ageing AS (
 SELECT i.id,i."purchaseOrderId" IS NOT NULL AS payable,
   greatest(0,current_date-i.posted::date) AS days, greatest(0,i.total-coalesce(p.paid,0)) AS due
 FROM visible_invoices i LEFT JOIN payments p ON p."invoiceId"=i.id
), stock AS (
 SELECT m."postedAt",m.quantity,m."sourceKey",coalesce(m."extendedValue",round(m.quantity*m."unitCost",4)) AS value
 FROM "StockMovement" m JOIN "Warehouse" w ON w.id=m."warehouseId"
 WHERE m."organizationId"=%(org)s AND EXISTS (SELECT 1 FROM scopes s WHERE s.department_id IS NULL
 AND (s.branch_id IS NULL OR s.branch_id=w."branchId") AND (s.warehouse_id IS NULL OR s.warehouse_id=w.id))
), stock_kpi AS (
 SELECT coalesce(sum(value),0) AS closing,
 coalesce(sum(value) FILTER (WHERE "postedAt"<current_date-30),0) AS opening,
 coalesce(-sum(value) FILTER (WHERE "postedAt">=current_date-30 AND "sourceKey" LIKE 'SALE:%%'),0)
 - coalesce(sum(value) FILTER (WHERE "postedAt">=current_date-30 AND "sourceKey" LIKE 'REV:%%' AND quantity>0),0) AS cost
 FROM stock
)
SELECT jsonb_build_object(
 'purchaseOrders',(SELECT count(*) FROM po),
 'salesOrders',(SELECT count(*) FROM so),
 'postedInvoices',(SELECT count(*) FROM visible_invoices),
 'billedTotal',(SELECT coalesce(sum(total),0)::numeric(30,4)::text FROM visible_invoices),
 'stockValue',(SELECT CASE WHEN EXISTS(SELECT 1 FROM scopes WHERE department_id IS NULL) THEN closing::numeric(30,4)::text END FROM stock_kpi),
 'inventoryTurnover30Days',(SELECT CASE WHEN opening+closing>0 THEN round(2*cost/(opening+closing),4)::text END FROM stock_kpi),
 'procurementCycleHours',(SELECT round(avg(extract(epoch FROM r."receivedAt"-a."createdAt")/3600),2)::text
   FROM po JOIN "Receipt" r ON r."orderId"=po.id
   JOIN "AuditRecord" a ON a."organizationId"=po."organizationId" AND a."entityId"=po.id::text AND a.action='purchase'
   WHERE po.status='POSTED'),
 'salesGross30Days',(SELECT coalesce(sum(total),0)::numeric(30,4)::text FROM visible_invoices WHERE "salesOrderId" IS NOT NULL AND posted>=current_date-30),
 'accountsPayableAgeing',(SELECT jsonb_build_object(
 '0–30',coalesce(sum(due) FILTER(WHERE days<=30),0)::numeric(30,4)::text,
 '31–60',coalesce(sum(due) FILTER(WHERE days BETWEEN 31 AND 60),0)::numeric(30,4)::text,
 '61+',coalesce(sum(due) FILTER(WHERE days>60),0)::numeric(30,4)::text) FROM ageing WHERE payable),
 'accountsReceivableAgeing',(SELECT jsonb_build_object(
 '0–30',coalesce(sum(due) FILTER(WHERE days<=30),0)::numeric(30,4)::text,
 '31–60',coalesce(sum(due) FILTER(WHERE days BETWEEN 31 AND 60),0)::numeric(30,4)::text,
 '61+',coalesce(sum(due) FILTER(WHERE days>60),0)::numeric(30,4)::text) FROM ageing WHERE NOT payable)
)
"""


@router.post("/reports/consolidated")
def consolidated(input: ReportRequest):
    url = os.getenv("FINANCE_DATABASE_URL")
    if not url:
        raise HTTPException(503, "REPORTING_UNAVAILABLE")
    try:
        with psycopg.connect(url, connect_timeout=2, options="-c statement_timeout=1800") as connection:
            connection.read_only = True
            row = connection.execute(REPORT, {
                "org": input.organization_id,
                "scopes": Jsonb([item.model_dump(mode="json") for item in input.scopes]),
            }).fetchone()
    except psycopg.Error:
        raise HTTPException(503, "REPORTING_UNAVAILABLE") from None
    return {"data": row[0]}
