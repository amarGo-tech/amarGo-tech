import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { hashPassword } = await import("../src/platform/auth/credentials.js");
const { registerStoreAccount } = await import("../services/store-service/services/store.service.js");

const form = {
  storeName: "Test", ownerName: "Owner", address: "UB", phone: "9911 2233",
  username: "new-store@gmail.com", password: "Passw0rd!",
};
const customer = {
  id: "u1", email: "new-store@gmail.com", phone: "99112233", status: "ACTIVE",
  passwordHash: hashPassword("Passw0rd!"), tenantMemberships: [],
};

function stub({ users = [], transaction }) {
  const client = getPrisma();
  Object.defineProperty(client, "user", { configurable: true, value: { findMany: async () => users } });
  Object.defineProperty(client, "$transaction", { configurable: true, value: transaction });
}

test("a customer's Gmail and phone can also register a store", async () => {
  let updated;
  stub({
    users: [customer],
    transaction: async (run) => run({
      tenant: { create: async () => ({ id: "t1" }) },
      store: { create: async () => ({ id: "s1", name: "Test" }) },
      user: {
        update: async (query) => { updated = query; return { id: "u1" }; },
        create: async () => assert.fail("must not create a second account"),
      },
    }),
  });

  assert.equal((await registerStoreAccount(form)).userId, "u1");
  assert.deepEqual(updated, { where: { id: "u1" }, data: { tenantMemberships: { create: { tenantId: "t1", role: "STORE_ADMIN" } } } });
});

test("a second store, or a wrong password, is refused before any write", async () => {
  const transaction = async () => assert.fail("must not write");
  stub({ users: [{ ...customer, tenantMemberships: [{ role: "STORE_ADMIN" }] }], transaction });
  await assert.rejects(registerStoreAccount(form), { statusCode: 409 });
  stub({ users: [customer], transaction });
  await assert.rejects(registerStoreAccount({ ...form, password: "Wrong0ne!" }), { statusCode: 409 });
});

test("a unique conflict raised during the write is also a 409", async () => {
  stub({ transaction: async () => { throw Object.assign(new Error("unique"), { code: "P2002" }); } });
  await assert.rejects(registerStoreAccount(form), { statusCode: 409 });
});

test("a phone with no usable digits is rejected before any write", async () => {
  stub({ transaction: async () => assert.fail("must not write") });
  await assert.rejects(registerStoreAccount({ ...form, phone: "утасгүй" }), { statusCode: 400 });
});
