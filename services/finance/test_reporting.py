import os
import time

import psycopg
import pytest
from psycopg.types.json import Jsonb
from fastapi.testclient import TestClient

from main import app
from reporting import REPORT


@pytest.mark.skipif(not os.getenv("FINANCE_DATABASE_URL"), reason="requires synthetic PostgreSQL")
def test_scoped_reporting_benchmark():
    with psycopg.connect(os.environ["FINANCE_DATABASE_URL"]) as connection:
        connection.read_only = True
        org = connection.execute('SELECT id FROM "Organization" WHERE code=%s', ("DEMO",)).fetchone()[0]
        expected = connection.execute(
            'SELECT count(*) FROM "PurchaseOrder" WHERE "organizationId"=%s', (org,)
        ).fetchone()[0]
        plan = connection.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + REPORT, {
            "org": org, "scopes": Jsonb([{}]),
        }).fetchone()[0][0]
    with TestClient(app) as client:
        started = time.perf_counter()
        response = client.post("/api/v1/reports/consolidated", json={
            "organization_id": str(org), "scopes": [{}],
        }, headers={"x-service-key": os.environ["FINANCE_SERVICE_KEY"]})
        assert response.status_code == 200
        data = response.json()["data"]
        assert data["purchaseOrders"] == expected
        assert "accountsReceivableAgeing" in data
        print(f"Report SQL execution {plan['Execution Time']:.3f} ms; HTTP {1000 * (time.perf_counter()-started):.1f} ms")
