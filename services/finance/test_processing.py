import asyncio
import time

import httpx
from main import app

HEADERS = {"x-service-key": "synthetic-test-key"}
ENTRIES = [
    {"account": "1200", "debit": "10.1250", "credit": "0"},
    {"account": "2100", "debit": "0", "credit": "10.1250"},
]


def call(path, body, headers=HEADERS):
    async def send():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.post("/api/v1/" + path, json=body, headers=headers)
    return asyncio.run(send())


def test_authentication_and_journal(monkeypatch):
    monkeypatch.setenv("FINANCE_SERVICE_KEY", HEADERS["x-service-key"])
    assert call("journal/validate", {"entries": ENTRIES}, {}).status_code == 403
    assert call("journal/validate", {"entries": ENTRIES}).json()["data"]["balanced"] is True
    invalid = [ENTRIES[0], {**ENTRIES[1], "credit": "9.9900"}]
    assert call("journal/validate", {"entries": invalid}).json()["data"]["balanced"] is False
    assert call("journal/validate", {"entries": []}).status_code == 422


def test_tax_and_reconciliation(monkeypatch):
    monkeypatch.setenv("FINANCE_SERVICE_KEY", HEADERS["x-service-key"])
    assert call("tax", {"net": "10.01", "rate": "18"}).json()["data"] == {"tax": "1.8018", "gross": "11.8118"}
    assert call("tax", {"net": "10", "rate": "101"}).status_code == 422
    result = call("reconcile", {"expected": {"A": "1", "B": "2"}, "actual": {"B": "2", "C": "3"}})
    assert [row["reference"] for row in result.json()["data"]] == ["A", "C"]


def test_deterministic_export_and_analytics(monkeypatch):
    monkeypatch.setenv("FINANCE_SERVICE_KEY", HEADERS["x-service-key"])
    entries = ENTRIES * 250
    start = time.monotonic()
    first = call("journal/export", {"entries": entries})
    second = call("journal/export", {"entries": entries[::-1]})
    assert first.status_code == second.status_code == 200
    assert first.text == second.text
    assert len(first.text.splitlines()) == 501
    print(f"500-line deterministic CSV pair: {time.monotonic() - start:.4f}s")
    data = call("analytics", {"purchases": 3, "sales": 4, "invoices": 2, "billed": "21.10", "stock_value": "10.15"})
    assert data.json()["data"] == {"purchaseOrders": 3, "salesOrders": 4, "postedInvoices": 2, "billedTotal": "21.1000", "stockValue": "10.1500"}

