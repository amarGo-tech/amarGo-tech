import assert from "node:assert/strict";
import { test } from "node:test";
import { reloadWhenOutdated } from "../src/shared/freshVersion.ts";

const page = (name) => `<!doctype html><script type="module" crossorigin src="/assets/${name}.js"></script>`;

test("a page reloads only after a long absence and only when a new version is out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  let published = page("index-old");
  let reloads = 0;
  let onChange;
  globalThis.document = {
    hidden: false,
    querySelector: () => ({ getAttribute: () => "/assets/index-old.js" }),
    addEventListener: (_name, listener) => { onChange = listener; },
  };
  globalThis.window = { location: { reload: () => { reloads += 1; } } };
  t.mock.method(globalThis, "fetch", async () => new Response(published));
  const leaveFor = async (minutes) => {
    document.hidden = true;
    await onChange();
    t.mock.timers.tick(minutes * 60_000);
    document.hidden = false;
    await onChange();
  };

  reloadWhenOutdated();
  await leaveFor(60);
  assert.equal(reloads, 0, "same version");
  published = page("index-new");
  await leaveFor(5);
  assert.equal(reloads, 0, "a short trip to the bank app never reloads checkout");
  published = "Service unavailable";
  await leaveFor(60);
  assert.equal(reloads, 0, "an error page is not a new version");
  published = page("index-new");
  await leaveFor(60);
  assert.equal(reloads, 1);
});
