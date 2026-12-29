import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { hashPassword } = await import("../src/platform/auth/credentials.js");
const { registerFirstPlatformAdmin } = await import("../services/admin-service/services/admin-auth.service.js");

const form = { fullName: "Admin", username: "used@gmail.com", password: "Passw0rd!" };
const stub = (name, value) => Object.defineProperty(getPrisma(), name, { configurable: true, value });
const existing = { id: "u1", email: "used@gmail.com", status: "ACTIVE", passwordHash: hashPassword("Passw0rd!") };

test("a used Gmail gains the admin role only with its own password", async () => {
  let update;
  stub("userRole", { count: async () => 0 });
  stub("role", { upsert: async () => ({ id: "admin-role" }) });
  stub("user", {
    findMany: async () => [existing],
    update: async (query) => { update = query; return { ...existing, fullName: "Admin", userRoles: [] }; },
    create: async () => assert.fail("must not create a second account"),
  });

  await assert.rejects(registerFirstPlatformAdmin({ ...form, password: "Wrong0ne!" }), { statusCode: 409 });
  assert.equal(update, undefined);
  await registerFirstPlatformAdmin(form);
  assert.deepEqual(update, { where: { id: "u1" }, data: { userRoles: { create: { roleId: "admin-role" } } } });
});
