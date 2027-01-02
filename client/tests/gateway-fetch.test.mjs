import assert from "node:assert/strict";
import { test } from "node:test";

const gateway = "https://amar-go-gateway.onrender.com/api";
const service = "https://amar-go-employee.onrender.com/api";
const json = (status, body = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
const challenge = (status = 429) => new Response("<title>Just a moment...</title>", { status, headers: { "content-type": "text/html" } });
const noAnswer = () => { throw new TypeError("Failed to fetch"); };

// Each test gets its own copy of the module, because it remembers the last working address.
let copy = 0;
async function setup(...answers) {
  const { gatewayFetch, directServiceUrl } = await import(`../src/shared/gatewayFetch.ts?copy=${copy += 1}`);
  const urls = [];
  const send = async (url) => { urls.push(url); return answers.shift()(); };
  return { urls, directServiceUrl, call: (path, init) => gatewayFetch(`${gateway}${path}`, init, send) };
}

const post = { method: "POST", body: "{}" };

test("a refusal page in front of the service sends the same request straight to the service", async () => {
  for (const refusal of [challenge(429), challenge(403), json(503, { code: "UPSTREAM_BLOCKED" })]) {
    const { urls, call } = await setup(() => refusal, () => json(200, { accessToken: "t" }));
    const response = await call("/courier/auth/login", post);
    assert.equal((await response.json()).accessToken, "t");
    assert.deepEqual(urls, [`${gateway}/courier/auth/login`, `${service}/courier/auth/login`]);
  }
});

test("our own limits and errors are never worked around", async () => {
  for (const [status, code] of [[429, "RATE_LIMITED"], [403, "FORBIDDEN"], [401, "INVALID_TOKEN"], [503, "OTHER"], [500, "INTERNAL_SERVER_ERROR"]]) {
    const { urls, call } = await setup(() => json(status, { code }));
    const response = await call("/courier/auth/login", post);
    assert.equal(response.status, status);
    assert.equal((await response.json()).code, code, "the body can still be read");
    assert.equal(urls.length, 1);
  }
});

test("after a refusal the service address is used for a while, and back again if that fails", async () => {
  const { urls, call } = await setup(() => challenge(), () => json(200), () => json(200), noAnswer, () => json(200), () => json(200));
  await call("/courier/dashboard");
  await call("/courier/dashboard");
  await call("/courier/dashboard");
  await call("/courier/dashboard");
  assert.deepEqual(urls.map((url) => url.startsWith(gateway) ? "gateway" : "service"), ["gateway", "service", "service", "service", "gateway", "gateway"]);
});

test("with no answer, reads and sign-ins are repeated but an order is never sent twice", async () => {
  const read = await setup(noAnswer, () => json(200));
  assert.equal((await read.call("/customer/stores?page=1")).status, 200);
  assert.equal(read.urls[1], "https://amar-go-customer.onrender.com/api/customer/stores?page=1");

  const order = await setup(noAnswer, () => json(200));
  await assert.rejects(order.call("/customer/orders", post), TypeError);
  assert.equal(order.urls.length, 1);
  await order.call("/customer/orders", post);
  assert.equal(order.urls[1], "https://amar-go-customer.onrender.com/api/customer/orders", "the next try takes the other way");
});

test("a cancelled request stops at once, and other addresses are left alone", async () => {
  const { urls, call, directServiceUrl } = await setup(noAnswer);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(call("/courier/dashboard", { signal: controller.signal }));
  assert.equal(urls.length, 1);
  for (const url of ["http://127.0.0.1:3000/api/courier/dashboard", `${gateway}/health`, `${gateway}/couriers/x`, "https://example.com/api/courier/x"]) {
    assert.equal(directServiceUrl(url), null, url);
  }
});
