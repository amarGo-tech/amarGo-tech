import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { registerFirstPlatformAdmin } = await import("../services/admin-service/services/admin-auth.service.js");

test("registering an admin with an already used Gmail is a 409, not a 500", async () => {
  const stub = (name, value) => Object.defineProperty(getPrisma(), name, { configurable: true, value });
  stub("userRole", { count: async () => 0 });
  stub("user", { findUnique: async () => ({ id: "other" }), create: async () => assert.fail("must not write") });

  await assert.rejects(
    registerFirstPlatformAdmin({ fullName: "Admin", username: "used@gmail.com", password: "Passw0rd!" }),
    { statusCode: 409 },
  );
});
