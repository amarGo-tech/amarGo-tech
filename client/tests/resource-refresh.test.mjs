import assert from "node:assert/strict";
import { test } from "node:test";
import { createResourceRefresh, RateLimitError } from "../src/shared/resourceRefresh.ts";

function setup(t, load) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const calls = [];
  const errors = [];
  const refresh = createResourceRefresh(async (signal) => {
    calls.push(Date.now());
    return load?.(signal, calls.length);
  }, (error) => errors.push(error), 5000);
  t.after(refresh.stop);
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await new Promise((done) => setImmediate(done));
  };
  return { refresh, tick, calls, errors };
}

test("store polls and socket bursts share one timer, hidden and unmounted tabs stay quiet", async (t) => {
  const { refresh, tick, calls } = setup(t);
  await refresh.refetch();
  for (let second = 1; second <= 60; second++) {
    await tick(1000);
    if (second % 15 === 0) await refresh.refetch({ silent: true });
  }
  assert.ok(calls.length >= 10 && calls.length <= 16);
  const before = calls.length;
  refresh.setHidden(true);
  await tick(60_000);
  await refresh.refetch({ silent: true });
  assert.equal(calls.length, before);
  refresh.setHidden(false);
  await tick(0);
  for (let i = 0; i < 100; i++) await refresh.refetch({ silent: true });
  assert.equal(calls.length, before + 1);
  await tick(3000);
  assert.equal(calls.length, before + 2);
  refresh.stop();
  await tick(60_000);
  assert.equal(calls.length, before + 2);
});

test("a slow request cannot overlap another, and queued updates get one trailing read", async (t) => {
  const gate = Promise.withResolvers();
  const { refresh, tick, calls } = setup(t, (_, n) => n === 1 ? gate.promise : "fresh");
  const first = refresh.refetch();
  await tick(6000);
  for (let i = 0; i < 20; i++) await refresh.refetch({ silent: true });
  assert.equal(calls.length, 1);
  gate.resolve("first");
  assert.equal(await first, "first");
  await tick(1);
  assert.equal(calls.length, 2);
});

test("429 blocks manual, focus and live refreshes until Retry-After, then recovers", async (t) => {
  const { refresh, calls, tick, errors } = setup(t, (_, n) => {
    if (n === 1) throw new RateLimitError("limited", "30");
    return "ok";
  });
  await refresh.refetch();
  refresh.setHidden(true);
  await tick(10_000);
  refresh.setHidden(false);
  await refresh.refetch();
  await refresh.refetch({ silent: true });
  await tick(19_999);
  assert.equal(calls.length, 1);
  await tick(1);
  assert.equal(calls[1] - calls[0], 30_000);
  await tick(5000);
  assert.equal(calls.length, 3);
  assert.equal(errors.length, 1);
});

test("Retry-After accepts dates and falls back to one minute when missing", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  assert.equal(new RateLimitError("", new Date(Date.now() + 7000).toUTCString()).retryAfterMs, 7000);
  for (const value of [null, "", "invalid"]) assert.equal(new RateLimitError("", value).retryAfterMs, 60_000);
});
