import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { courierRatings } = await import("../src/platform/ratings/courier-ratings.js");
const { rateDelivery } = await import("../services/customer-service/services/customer.service.js");

function stub(values) {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(getPrisma(), name, { configurable: true, value });
}

test("a courier nobody has rated yet starts at 0", async () => {
  const client = { $queryRaw: async () => [{ count: 0, average: 0 }], auditLog: { findMany: async () => [] } };
  assert.deepEqual(await courierRatings(client, "courier"), { count: 0, average: 0, latest: [] });
});

test("only the customer of a delivered order can rate it, with 1 to 5 stars", async () => {
  let order = null;
  let asked;
  stub({
    order: { findFirst: async ({ where }) => { asked = where; return order; } },
    $transaction: async () => assert.fail("nothing may be saved"),
  });
  await assert.rejects(rateDelivery(undefined, "order", { score: 5 }), { statusCode: 401 });
  for (const score of [0, 6, 4.5, "x", null]) await assert.rejects(rateDelivery("user", "order", { score }), { statusCode: 400 });
  await assert.rejects(rateDelivery("user", "order", { score: 5 }), { statusCode: 404 });
  assert.deepEqual(asked, { id: "order", customer: { userId: "user" } });
  order = { id: "order", deliveryAssignments: [] };
  await assert.rejects(rateDelivery("user", "order", { score: 5 }), { statusCode: 409 });
});

test("a second rating of the same order replaces the first", async () => {
  const saved = new Map();
  const client = {
    auditLog: { upsert: async ({ where, update, create }) => saved.set(where.id, saved.has(where.id) ? { ...saved.get(where.id), ...update } : create) },
    $queryRaw: async () => [{ count: saved.size, average: [...saved.values()][0].metadata.score }],
    deliveryEmployee: { update: async ({ data }) => { client.average = data.rating; } },
  };
  stub({
    order: { findFirst: async () => ({ id: "order", tenantId: "tenant", store: { name: "Shop" }, deliveryAssignments: [{ employeeId: "courier" }] }) },
    $transaction: async (run) => run(client),
  });
  await rateDelivery("user", "order", { score: 2 });
  assert.deepEqual(await rateDelivery("user", "order", { score: 5, comment: " Thanks " }), { rating: { score: 5, comment: "Thanks" } });
  assert.equal(saved.size, 1);
  assert.equal([...saved.values()][0].entityId, "courier");
  assert.equal(client.average, 5);
});
