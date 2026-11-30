import csv
import io
import os
from decimal import Decimal, ROUND_HALF_UP
from hmac import compare_digest
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field

Money = Annotated[Decimal, Field(ge=0, max_digits=20, decimal_places=4)]
SCALE = Decimal("0.0001")


def authenticate(x_service_key: Annotated[str | None, Header()] = None):
    expected = os.getenv("FINANCE_SERVICE_KEY")
    if not expected or not x_service_key or not compare_digest(expected.encode(), x_service_key.encode()):
        raise HTTPException(403, "FORBIDDEN")


router = APIRouter(prefix="/api/v1", dependencies=[Depends(authenticate)])


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Entry(StrictModel):
    account: Annotated[str, Field(pattern=r"^[A-Za-z0-9_.-]{1,40}$")]
    debit: Money
    credit: Money


class JournalInput(StrictModel):
    entries: Annotated[list[Entry], Field(min_length=2, max_length=500)]


def totals(entries):
    return sum(entry.debit for entry in entries), sum(entry.credit for entry in entries)


@router.post("/journal/validate")
def validate_journal(input: JournalInput):
    debit, credit = totals(input.entries)
    balanced = debit == credit and debit > 0 and all(
        (entry.debit > 0) != (entry.credit > 0) for entry in input.entries
    )
    return {"data": {"balanced": balanced, "debit": str(debit), "credit": str(credit)}}


class TaxInput(StrictModel):
    net: Money
    rate: Annotated[Decimal, Field(ge=0, le=100, decimal_places=4)]


@router.post("/tax")
def tax(input: TaxInput):
    value = (input.net * input.rate / 100).quantize(SCALE, rounding=ROUND_HALF_UP)
    return {"data": {"tax": str(value), "gross": str(input.net + value)}}


class Reconciliation(StrictModel):
    expected: Annotated[dict[str, Money], Field(max_length=500)]
    actual: Annotated[dict[str, Money], Field(max_length=500)]


@router.post("/reconcile")
def reconcile(input: Reconciliation):
    keys = sorted(input.expected.keys() | input.actual.keys())
    return {"data": [
        {"reference": key, "expected": str(input.expected[key]) if key in input.expected else None,
         "actual": str(input.actual[key]) if key in input.actual else None}
        for key in keys if input.expected.get(key) != input.actual.get(key)
    ]}


@router.post("/journal/export", response_class=PlainTextResponse)
def export(input: JournalInput):
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["Account", "Debit", "Credit"])
    for row in sorted(input.entries, key=lambda entry: (entry.account, entry.debit, entry.credit)):
        writer.writerow([row.account, format(row.debit, ".4f"), format(row.credit, ".4f")])
    return PlainTextResponse(output.getvalue(), media_type="text/csv")


class Metrics(StrictModel):
    purchases: Annotated[int, Field(ge=0)]
    sales: Annotated[int, Field(ge=0)]
    invoices: Annotated[int, Field(ge=0)]
    billed: Money
    stock_value: Decimal | None = None


@router.post("/analytics")
def analytics(input: Metrics):
    return {"data": {
        "purchaseOrders": input.purchases, "salesOrders": input.sales,
        "postedInvoices": input.invoices, "billedTotal": format(input.billed, ".4f"),
        "stockValue": format(input.stock_value, ".4f") if input.stock_value is not None else None,
    }}



class ImportCSV(StrictModel):
    csv: Annotated[str, Field(min_length=20, max_length=12000)]


@router.post("/journal/import")
def import_csv(input: ImportCSV):
    try:
        reader = csv.DictReader(io.StringIO(input.csv, newline=""), strict=True)
        if reader.fieldnames != ["Account", "Debit", "Credit"]:
            raise ValueError("Unknown columns")
        rows = list(reader)
        if not 2 <= len(rows) <= 60 or any(None in row for row in rows):
            raise ValueError("Invalid rows")
        entries = [Entry(account=row["Account"], debit=row["Debit"], credit=row["Credit"]) for row in rows]
    except (ValueError, csv.Error):
        raise HTTPException(422, "INVALID_ACCOUNTING_CSV") from None
    if not validate_journal(JournalInput(entries=entries))["data"]["balanced"]:
        raise HTTPException(422, "UNBALANCED_JOURNAL")
    return {"data": [{"code": entry.account, "debit": format(entry.debit, ".4f"),
                      "credit": format(entry.credit, ".4f")} for entry in entries]}


@router.get("/vendor/{code}")
def sandbox_vendor(code: str):
    import re
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", code):
        raise HTTPException(400, "INVALID_VENDOR_CODE")
    return {"data": {"sandbox": True, "vendorCode": code, "acceptingOrders": not code.startswith("OFFLINE-")}}
