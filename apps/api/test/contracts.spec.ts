import { classifyMailError } from "../src/erp/mail-worker.js";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "../src/app.js";
import { money, decimal, orderTotal } from "../src/erp/ledger.js";

describe("public contracts", () => {
  it("returns liveness and a request correlation ID", async () => {
    const response = await request(app).get("/healthz").expect(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("protects ERP records and mutations", async () => {
    const response = await request(app).get("/api/v1/erp/records/purchase").expect(401);
    expect(response.body.error.code).toBe("UNAUTHORIZED");
    expect(response.body.error.requestId).toBe(response.headers["x-request-id"]);
    await request(app).post("/api/v1/erp/workflow/receive").send({}).expect(401);
  });
  it("rejects unknown versions with a stable error code", async () => {
    const response = await request(app).get("/api/v2/erp/records/sale").expect(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});
describe("ledger money", () => {
  it("uses exact decimals and rounds at the line boundary", () => {
    expect(money(decimal("0.00005")).toFixed(4)).toBe("0.0001");
    expect(orderTotal([{ quantity: decimal("6"), unitPrice: decimal("10.1250") }]).toFixed(4)).toBe("60.7500");
  });
});

describe("mail uncertainty", () => {
  it("permits a controlled retry after a definite connection refusal", () => {
    expect(classifyMailError(new TypeError("network failure", { cause: { code: "ECONNREFUSED" } }))).toBe("REJECTED");
  });
  it("leaves connection resets and elapsed deadlines for review", () => {
    expect(classifyMailError(new TypeError("network failure", { cause: { code: "ECONNRESET" } }))).toBe("UNCERTAIN");
    expect(classifyMailError(new DOMException("Deadline", "TimeoutError"))).toBe("UNCERTAIN");
  });
});
