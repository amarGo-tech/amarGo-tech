import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { readBankAccount } = await import("../src/platform/wallets/bank-account.js");
const { finishPayout, getWallet, realPayment, requestPayout } = await import("../src/platform/wallets/wallets.js");
const { acceptStoreOrder, markStoreOrderPrepared, requestStoreDelivery } = await import("../services/store-service/services/store.service.js");

function stub(values) {
  for (const [name, value] of Object.entries(values)) Object.defineProperty(getPrisma(), name, { configurable: true, value });
}

const account = { bankName: "Bank", accountNo: "5000 0000-01", accountName: " Test  Name " };
const store = { kind: "store", ownerId: "tenant", tenantId: "tenant", userId: "owner", name: "Shop", phone: null };

// A store with 10,000 from delivered orders and 3,000 on the way; withdrawals are kept in a list.
function storeClient() {
  const rows = [];
  const notifications = [];
  const client = {
    rows,
    notifications,
    $transaction: async (run) => run(client),
    $executeRaw: async () => 1,
    order: {
      aggregate: async ({ where }) => {
        assert.equal(where.tenantId, "tenant");
        assert.deepEqual(where.paymentInvoices, { some: realPayment });
        return { _sum: { subtotalMnt: where.status.in.includes("DELIVERED") ? 10_000n : 3_000n } };
      },
      findMany: async () => [{ id: "order-123456", subtotalMnt: 10_000n, createdAt: new Date(0) }],
    },
    auditLog: {
      create: async ({ data }) => rows.unshift({ id: `payout-${rows.length + 1}`, createdAt: new Date(), ...data }),
      findMany: async () => rows,
      findFirst: async ({ where }) => rows.find(({ id }) => id === where.id) ?? null,
      updateMany: async ({ where, data }) => {
        const found = rows.filter(({ id, action }) => id === where.id && action === where.action);
        for (const row of found) Object.assign(row, data);
        return { count: found.length };
      },
    },
    notification: { create: async ({ data }) => notifications.push(data) },
  };
  return client;
}

test("money goes to a plain account number or to an IBAN with right check digits", () => {
  assert.deepEqual(readBankAccount(account), { bankName: "Bank", accountNo: "5000000001", accountName: "Test Name" });
  assert.equal(readBankAccount({ ...account, accountNo: "mn19 0005 0050 2306 9101" }).accountNo, "MN190005005023069101");
  for (const wrong of [
    { accountNo: "1234567" }, { accountNo: "1234567890123" }, { accountNo: "50000000AB" },
    { accountNo: "MN200005005023069101" }, { bankName: " " }, { accountName: "A" },
  ]) {
    assert.throws(() => readBankAccount({ ...account, ...wrong }), { statusCode: 400 });
  }
  assert.throws(() => readBankAccount(), { statusCode: 400 });
});

test("a courier earns the delivery fee of a paid order, once per order", async () => {
  const credits = [];
  let balanceMnt;
  const client = {
    $transaction: async (run) => run(client),
    $executeRaw: async () => 1,
    courierWallet: { upsert: async () => ({ id: "wallet" }), update: async ({ data }) => { ({ balanceMnt } = data); } },
    deliveryAssignment: {
      findMany: async ({ where, distinct }) => {
        assert.equal(where.employeeId, "courier");
        assert.deepEqual(where.order.paymentInvoices, { some: realPayment });
        if (where.status !== "DELIVERED") return [{ order: { deliveryFeeMnt: 5_000n } }];
        assert.deepEqual(distinct, ["orderId"]);
        assert.deepEqual(where.order.deliveryAssignments, { none: { walletTransactions: { some: {} } } });
        return credits.length ? [] : [{ id: "delivery", deliveredAt: new Date(0), order: { deliveryFeeMnt: 6_700n, store: { name: "Shop" } } }];
      },
    },
    walletTransaction: {
      createMany: async ({ data }) => credits.push(...data),
      aggregate: async () => ({ _sum: { amountMnt: credits.reduce((sum, { amountMnt }) => sum + amountMnt, 0n) } }),
      findMany: async () => credits,
    },
    auditLog: { findMany: async () => [] },
  };

  await getWallet(client, "courier", "courier");
  const wallet = await getWallet(client, "courier", "courier");
  assert.equal(credits.length, 1);
  assert.equal(credits[0].assignmentId, "delivery");
  assert.equal(balanceMnt, 6_700);
  assert.deepEqual([wallet.balanceMnt, wallet.earnedMnt, wallet.pendingMnt], [6_700, 6_700, 5_000]);
  assert.equal(wallet.history[0].title, "Shop");
});

test("a store can take out what its goods brought in, one request at a time", async () => {
  const client = storeClient();
  for (const amountMnt of [0, -1, 1.5, "x", undefined]) {
    await assert.rejects(requestPayout(client, store, { ...account, amountMnt }), { statusCode: 400 });
  }
  await assert.rejects(requestPayout(client, store, { ...account, amountMnt: 10_001 }), { statusCode: 409, code: "BALANCE_TOO_LOW" });
  assert.equal(client.rows.length, 0);

  const wallet = await requestPayout(client, store, { ...account, amountMnt: 6_000 });
  assert.deepEqual([wallet.balanceMnt, wallet.requestedMnt, wallet.pendingMnt], [4_000, 6_000, 3_000]);
  assert.equal(wallet.account.accountNo, "5000000001");
  assert.equal(client.notifications[0].channel, "ADMIN");
  assert.ok(!JSON.stringify(client.notifications).includes("5000000001"), "the account number stays out of messages");
  await assert.rejects(requestPayout(client, store, { ...account, amountMnt: 1 }), { statusCode: 409, code: "PAYOUT_OPEN" });
});

test("an admin finishes a request once, and a refusal gives the money back", async () => {
  const client = storeClient();
  await requestPayout(client, store, { ...account, amountMnt: 6_000 });
  await assert.rejects(finishPayout(client, "unknown", { paid: true }, "admin"), { statusCode: 404 });
  await assert.rejects(finishPayout(client, "payout-1", { paid: false, reason: " " }, "admin"), { statusCode: 400 });

  await finishPayout(client, "payout-1", { paid: false, reason: "Wrong name" }, "admin");
  const refused = await getWallet(client, "store", "tenant");
  assert.deepEqual([refused.balanceMnt, refused.requestedMnt, refused.paidOutMnt], [10_000, 0, 0]);
  assert.deepEqual([refused.history[0].status, refused.history[0].reason], ["rejected", "Wrong name"]);
  await assert.rejects(finishPayout(client, "payout-1", { paid: true }, "admin"), { statusCode: 409 });

  await requestPayout(client, store, { ...account, amountMnt: 6_000 });
  await finishPayout(client, "payout-2", { paid: true }, "admin");
  const paid = await getWallet(client, "store", "tenant");
  assert.deepEqual([paid.balanceMnt, paid.requestedMnt, paid.paidOutMnt], [4_000, 0, 6_000]);
  assert.equal(client.notifications.at(-1).tenantId, "tenant");
});

test("a store works only on its own orders that are paid for and not delivered yet", async () => {
  let order;
  stub({
    tenant: { findUnique: async () => ({ id: "tenant", status: "ACTIVE" }) },
    subscription: { findFirst: async () => ({ status: "ACTIVE", endsAt: new Date(Date.now() + 60_000), plan: {} }) },
    order: { findFirst: async ({ where }) => { assert.equal(where.tenantId, "tenant"); return order; } },
    deliveryAssignment: { findMany: async () => [], create: async () => assert.fail("no courier may be called") },
    $transaction: async () => assert.fail("nothing may be changed"),
  });
  const actions = [
    () => acceptStoreOrder("tenant", "order"),
    () => markStoreOrderPrepared("tenant", "order"),
    () => requestStoreDelivery("tenant", { orderId: "order" }),
  ];
  for (const status of ["PAYMENT_PENDING", "PAYMENT_FAILED", "CANCELLED", "DELIVERED", "COMPLETED"]) {
    order = { id: "order", status };
    for (const act of actions) await assert.rejects(act(), { statusCode: 409, code: "ORDER_NOT_OPEN" }, status);
  }
  order = null;
  for (const act of actions) await assert.rejects(act(), { statusCode: 404 });
});
