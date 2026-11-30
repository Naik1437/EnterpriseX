import json
import logging
import time
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel

app = FastAPI(title="EnterpriseX Finance", version="1.0.0")
logger = logging.getLogger("uvicorn.error")


class ServiceStatus(BaseModel):
    status: str


@app.middleware("http")
async def observe(request: Request, call_next):
    request_id = str(uuid4())
    request.state.request_id = request_id
    started = time.monotonic()
    try:
        response = await call_next(request)
    except Exception:
        response = JSONResponse(status_code=500, content={
            "error": {"code": "INTERNAL_ERROR", "requestId": request_id}
        })
    response.headers["x-request-id"] = request_id
    logger.info(json.dumps({
        "requestId": request_id, "method": request.method,
        "status": response.status_code, "durationMs": round((time.monotonic() - started) * 1000)
    }))
    return response


@app.exception_handler(RequestValidationError)
async def invalid(request: Request, _exc: RequestValidationError):
    return JSONResponse(status_code=422, content={
        "error": {"code": "INVALID_INPUT", "requestId": request.state.request_id}
    })


@app.get("/healthz", response_model=ServiceStatus)
def health():
    return ServiceStatus(status="ok")


@app.get("/readyz", response_model=ServiceStatus)
def ready():
    return ServiceStatus(status="ready")


@app.get("/api/v1/capabilities")
def capabilities():
    return {"data": {"service": "finance-processing", "version": 1}}

from processing import router
import reporting

app.include_router(router)
