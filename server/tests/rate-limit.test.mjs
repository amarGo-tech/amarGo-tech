import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { signJwt } from "../src/platform/http/jwt.js";
import { errorHandler } from "../services/gateway/middlewares/error-handler.middleware.js";

// Never use the application's Redis or session credentials in these tests.
const port = Number(process.env.TEST_REDIS_PORT);
process.env.REDIS_URL = port ? `redis://127.0.0.1:${port}` : "";
process.env.REDIS_KEY_PREFIX = `test-${randomUUID()}`;
process.env.JWT_SECRET = randomUUID();
const { rateLimitMiddleware } = await import("../services/gateway/middlewares/rate-limit.middleware.js");
const { redisClient } = await import("../src/platform/redis/client.js");

const storeToken = (sub, tenantId = "one", role = "STORE_ADMIN") =>
  signJwt({ sub, tenantId, roles: [role] });

async function setup(t) {
  const app = express();
  app.use(rateLimitMiddleware({ maxRequests: 2, windowMs: 60_000 }));
  app.use((_req, res) => res.sendStatus(200));
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((done) => server.close(done)));
  return (path, token, method = "GET") => fetch(`http://127.0.0.1:${server.address().port}/api/store/${path}`, {
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test("signed store reads are isolated on a shared IP and still limited per identity and path", async (t) => {
  const request = await setup(t);
  const token = storeToken("alice");
  const first = await request("dashboard", token);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("retry-after"), null);
  assert.equal((await request("dashboard", token)).status, 200);
  const limited = await request("dashboard", token);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, "RATE_LIMITED");
  assert.equal(limited.headers.get("access-control-expose-headers"), "Retry-After");
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  assert.equal((await request("dashboard", storeToken("bob"))).status, 200);
  assert.equal((await request("dashboard", storeToken("alice", "two"))).status, 200);
  assert.equal((await request("notifications", token)).status, 200);
});

test("unverified and unrelated identities share the anonymous quota, login remains IP limited", async (t) => {
  const request = await setup(t);
  assert.equal((await request("dashboard")).status, 200);
  assert.equal((await request("dashboard", "invalid")).status, 200);
  assert.equal((await request("dashboard", storeToken("other", "one", "CUSTOMER"))).status, 429);
  assert.equal((await request("auth/login", storeToken("a"), "POST")).status, 200);
  assert.equal((await request("auth/login", storeToken("b"), "POST")).status, 200);
  assert.equal((await request("auth/login", storeToken("c"), "POST")).status, 429);
});

if (redisClient) {
  test("Redis recovers counters without TTL and reports remaining time, not a fresh window", async (t) => {
    const request = await setup(t);
    const key = `${process.env.REDIS_KEY_PREFIX}:rate:127.0.0.1:GET:/api/store/notifications`;
    t.after(() => redisClient.del(key));
    await redisClient.set(key, 999);
    assert.equal((await request("notifications")).status, 200);
    assert.ok(await redisClient.command("PTTL", key) > 0);
    await redisClient.expire(key, 8);
    assert.equal((await request("notifications")).status, 200);
    const limited = await request("notifications");
    assert.equal(limited.status, 429);
    const wait = Number(limited.headers.get("retry-after"));
    assert.ok(wait > 0 && wait <= 8);
  });
}
