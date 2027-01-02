import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";

// A fake service stands behind the gateway; nothing leaves this computer.
let answer;
const seen = [];
const upstream = createServer((request, response) => {
  seen.push(request.headers);
  answer(response);
}).listen(0, "127.0.0.1");
await once(upstream, "listening");
process.env.COURIER_SERVICE_URL = `http://127.0.0.1:${upstream.address().port}`;
process.env.REDIS_URL = "";

const { createApiGatewayApp } = await import("../services/gateway/app.js");
const gateway = createApiGatewayApp().listen(0, "127.0.0.1");
await once(gateway, "listening");
test.after(() => {
  gateway.close();
  upstream.close();
});

const login = (headers = {}) => fetch(`http://127.0.0.1:${gateway.address().port}/api/courier/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: "https://courier.test", ...headers },
  body: "{}",
});

test("a refusal page from the host becomes a clear JSON answer the app can act on", async () => {
  for (const status of [429, 403]) {
    answer = (response) => response.writeHead(status, { "content-type": "text/html", "cf-mitigated": "challenge" }).end("<title>Just a moment...</title>");
    const result = await login();
    assert.equal(result.status, 503);
    assert.equal((await result.json()).code, "UPSTREAM_BLOCKED");
    assert.equal(result.headers.get("access-control-allow-origin"), "https://courier.test");
  }
});

test("a service's own 403, 429 and 401 pass through unchanged", async () => {
  for (const status of [403, 429, 401]) {
    answer = (response) => response.writeHead(status, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify({ code: `FROM_SERVICE_${status}` }));
    const result = await login();
    assert.equal(result.status, status);
    assert.equal((await result.json()).code, `FROM_SERVICE_${status}`);
  }
});

test("the visitor's proxy headers stay behind, identity headers go along", async () => {
  answer = (response) => response.writeHead(200, { "content-type": "application/json" }).end("{}");
  await login({
    Authorization: "Bearer abc",
    "CF-Connecting-IP": "203.0.113.9",
    "CDN-Loop": "cloudflare; loops=1",
    "X-Forwarded-For": "203.0.113.9, 198.51.100.4",
  });
  const headers = seen.at(-1);
  assert.equal(headers.authorization, "Bearer abc");
  assert.equal(headers.origin, "https://courier.test");
  for (const name of ["cf-connecting-ip", "cdn-loop", "x-forwarded-for"]) assert.equal(headers[name], undefined, name);
});
