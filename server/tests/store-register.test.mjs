import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { registerStoreAccount } = await import("../services/store-service/services/store.service.js");

const form = {
  storeName: "Test", ownerName: "Owner", address: "UB", phone: "9911 2233",
  username: "new-store@gmail.com", password: "Passw0rd!",
};

function stub({ findFirst = async () => null, transaction }) {
  const client = getPrisma();
  Object.defineProperty(client, "user", { configurable: true, value: { findFirst } });
  Object.defineProperty(client, "$transaction", { configurable: true, value: transaction });
}

test("a Gmail registration with an already used phone is a 409, not a 500", async () => {
  stub({
    findFirst: async ({ where }) => (where.phone === "99112233" ? { id: "other" } : null),
    transaction: async () => assert.fail("must not write"),
  });
  await assert.rejects(registerStoreAccount(form), { statusCode: 409, message: /утасны дугаар/ });
});

test("a unique conflict raised during the write is also a 409", async () => {
  stub({ transaction: async () => { throw Object.assign(new Error("unique"), { code: "P2002" }); } });
  await assert.rejects(registerStoreAccount(form), { statusCode: 409 });
});

test("a phone with no usable digits is rejected before any write", async () => {
  stub({ transaction: async () => assert.fail("must not write") });
  await assert.rejects(registerStoreAccount({ ...form, phone: "утасгүй" }), { statusCode: 400 });
});
