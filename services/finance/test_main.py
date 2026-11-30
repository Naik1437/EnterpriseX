from fastapi.testclient import TestClient
from main import app


def test_health_and_readiness():
    with TestClient(app) as client:
        for path, status in [("/healthz", "ok"), ("/readyz", "ready")]:
            response = client.get(path)
            assert response.status_code == 200
            assert response.json() == {"status": status}
            assert response.headers["x-request-id"]


def test_versioned_boundary():
    with TestClient(app) as client:
        assert client.get("/api/v1/capabilities").json()["data"]["version"] == 1
        assert client.get("/api/v2/capabilities").status_code == 404
