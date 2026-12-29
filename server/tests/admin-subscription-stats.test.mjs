import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { getAdminDashboardStats } = await import("../services/admin-service/repositories/admin.repository.js");

test("subscription revenue counts priced payments, split by month", async () => {
  const client = getPrisma();
  const stub = (name, value) => Object.defineProperty(client, name, { configurable: true, value });
  stub("deliveryAssignment", { count: async () => 0 });
  stub("tenant", { count: async () => 2 });
  stub("ledgerEntry", { aggregate: async () => ({ _sum: { amountMnt: null } }) });
  let where;
  stub("subscription", {
    findMany: async (query) => {
      where = query.where;
      return [new Date(), new Date("2020-01-01")].map((createdAt) => ({ createdAt, plan: { monthlyPriceMnt: 50000n } }));
    },
  });

  const stats = await getAdminDashboardStats();
  assert.deepEqual(where, { plan: { monthlyPriceMnt: { gt: 0 } } });
  assert.equal(stats.subscriptionRevenueMnt, 100000n);
  assert.equal(stats.subscriptionMonthMnt, 50000n);
  assert.equal(stats.subscriptionPayments, 2);
});
