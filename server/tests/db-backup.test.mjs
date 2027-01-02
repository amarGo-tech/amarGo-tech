import assert from "node:assert/strict";
import { test } from "node:test";
import { connection, takenAt, worthKeeping } from "../../scripts/postgres-tools.mjs";

// Names of backups taken every so many hours, oldest first.
function taken(from, to, hours = 1) {
  const files = [];
  for (const time = new Date(from); time <= to; time.setHours(time.getHours() + hours)) {
    files.push(`amargo-${time.toLocaleString("sv-SE").slice(0, 16).replace(/[: ]/g, "-")}.dump`);
  }
  return files;
}

test("thinning after every hourly backup leaves three full days, a month of days and every month", () => {
  const now = new Date(2027, 2, 20, 12, 5);
  let kept = [];
  for (const file of taken(new Date(2026, 11, 29, 9, 5), now)) kept = worthKeeping([...kept, file], takenAt(file));
  assert.deepEqual(kept, [
    "amargo-2026-12-29-09-05.dump", "amargo-2027-01-01-00-05.dump", "amargo-2027-02-01-00-05.dump",
    ...taken(new Date(2027, 1, 18, 0, 5), new Date(2027, 2, 17, 0, 5), 24),
    ...taken(new Date(2027, 2, 17, 13, 5), now),
  ]);
});

test("after weeks without a backup the last ones are still there", () => {
  const files = ["amargo-2026-11-02-10-05.dump", "amargo-2026-12-29-20-05.dump"];
  assert.deepEqual(worthKeeping([...files, "amargo-2027-02-15-09-05.dump"], new Date(2027, 1, 15, 9, 5)), [...files, "amargo-2027-02-15-09-05.dump"]);
});

test("a clock that was set back deletes nothing", () => {
  const files = taken(new Date(2027, 0, 1), new Date(2027, 0, 9));
  assert.deepEqual(worthKeeping(files, new Date(2020, 0, 1)), files);
});

test("Render's internal address is turned into the one that works from outside", () => {
  const { PGHOST, PGSSLMODE, PGPASSWORD } = connection("postgresql://shop:p%40ss@dpg-abc-a/shop");
  assert.deepEqual([PGHOST, PGSSLMODE, PGPASSWORD], ["dpg-abc-a.singapore-postgres.render.com", "require", "p@ss"]);
  assert.equal(connection("postgresql://shop:x@dpg-abc-a.oregon-postgres.render.com/shop").PGHOST, "dpg-abc-a.oregon-postgres.render.com");
});
