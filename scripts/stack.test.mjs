import assert from "node:assert/strict";
import test from "node:test";

const origin = "http://localhost:3008";
const base = origin + "/api/v1";
const request = (path, options = {}) => fetch(base + path, options);
const post = (path, cookie, body) => request(path, {
  method: "POST",
  headers: { origin, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  body: body && JSON.stringify(body),
});
const cookies = response => response.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");

test("published services and private finance diagnostic respond", async () => {
  for (const url of [
    origin, "http://localhost:4008/healthz", "http://localhost:4008/readyz",
    "http://localhost:8008/readyz", "http://localhost:8089/healthz",
  ]) assert.equal((await fetch(url)).status, 200, url);
});

test("session rotation, replay revocation, and scoped module permissions", async () => {
  assert.ok(process.env.SEED_PASSWORD);
  assert.equal((await request("/me")).status, 401);
  assert.equal((await post("/auth/login", "", { email: "invalid", password: "aaa" })).status, 400);
  for (const [role, module] of [
    ["procurement", "procurement"], ["warehouse", "inventory"], ["sales", "sales"],
    ["finance", "finance"], ["manager", "approvals"], ["admin", "admin"],
  ]) {
    const login = await post("/auth/login", "", { email: role + "@example.test", password: process.env.SEED_PASSWORD });
    assert.equal(login.status, 204, role);
    const original = cookies(login);
    const me = await request("/me", { headers: { cookie: original } });
    assert.equal(me.status, 200);
    const { data } = await me.json();
    assert.ok(data.modules.includes(module));
    const grant = data.grants.find(candidate => candidate.modules.includes(module));
    const params = new URLSearchParams(Object.entries(grant).filter(([key, value]) => key.endsWith("Id") && value));
    assert.equal((await request("/modules/" + module + "?" + params, { headers: { cookie: original } })).status, 200);
    if (role !== "admin") assert.equal((await request("/modules/admin?" + params, { headers: { cookie: original } })).status, 403);
    if (role === "warehouse") {
      params.delete("warehouseId");
      assert.equal((await request("/modules/inventory?" + params, { headers: { cookie: original } })).status, 403);
      const rotation = await post("/auth/refresh", original);
      assert.equal(rotation.status, 204);
      assert.equal((await post("/auth/refresh", original)).status, 401);
      assert.equal((await request("/me", { headers: { cookie: cookies(rotation) } })).status, 401);
    } else {
      assert.equal((await post("/auth/logout", original)).status, 204);
      assert.equal((await request("/me", { headers: { cookie: original } })).status, 401);
    }
  }
});

test("login rejects an untrusted origin and throttles repeated credential attempts", async () => {
  const denied = await request("/auth/login", { method: "POST", headers: { origin: "https://outside.example" } });
  assert.equal(denied.status, 403);
  const email = "throttle-" + globalThis.crypto.randomUUID() + "@example.test";
  for (let index = 0; index < 12; index++) {
    assert.equal((await post("/auth/login", "", { email, password: "unused" })).status, 401);
  }
  const limited = await post("/auth/login", "", { email, password: "unused" });
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
});
