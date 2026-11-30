\set ON_ERROR_STOP on
SELECT j.reference
FROM "Journal" j LEFT JOIN "JournalLine" l ON l."journalId"=j.id
WHERE j.status='POSTED' GROUP BY j.id
HAVING COALESCE(SUM(l.debit),0) <> COALESCE(SUM(l.credit),0) OR COALESCE(SUM(l.debit),0)=0;

SELECT "organizationId","warehouseId","productId"
FROM "StockMovement" GROUP BY 1,2,3
HAVING SUM(quantity)<0 OR SUM(COALESCE("extendedValue",ROUND(quantity*"unitCost",4))) < 0
 OR (SUM(quantity)=0 AND SUM(COALESCE("extendedValue",ROUND(quantity*"unitCost",4)))<>0);

SELECT 'invoice missing journal' AS incident,i.number AS reference FROM "Invoice" i
LEFT JOIN "Journal" j ON j."organizationId"=i."organizationId" AND j.reference='INV:'||i.id::text
WHERE i.status='POSTED' AND j.id IS NULL
UNION ALL
SELECT 'payment missing journal',p.reference FROM "Payment" p
LEFT JOIN "Journal" j ON j."organizationId"=p."organizationId" AND j.reference='PAY:'||p.id::text WHERE j.id IS NULL
UNION ALL
SELECT 'posted purchase missing receipt',o.number FROM "PurchaseOrder" o
LEFT JOIN "Receipt" r ON r."organizationId"=o."organizationId" AND r."orderId"=o.id
WHERE o.status='POSTED' AND r.id IS NULL;
