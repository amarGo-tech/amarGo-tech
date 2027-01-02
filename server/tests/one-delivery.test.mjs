import assert from "node:assert/strict";
import { test } from "node:test";

// Stubbed Prisma client; the database is never contacted.
process.env.DATABASE_URL = "postgresql://test:test@127.0.0.1:1/test?sslmode=disable";
const { getPrisma } = await import("../src/database/prisma.js");
const { busyCourierWhere } = await import("../src/platform/dispatch/open-assignments.js");
const { acceptDeliveryAssignment } = await import("../services/courier-service/repositories/courier.repository.js");

function stubTransaction(client) {
  Object.defineProperty(getPrisma(), "$transaction", { configurable: true, value: (run) => run(client) });
}

test("a courier with an unfinished delivery cannot accept another one", async () => {
  const steps = [];
  stubTransaction({
    deliveryEmployee: {
      findUnique: async () => ({ id: "courier", online: true, verificationStatus: "ACTIVE" }),
      update: async () => steps.push("courier locked"),
    },
    deliveryAssignment: {
      findFirst: async ({ where }) => {
        steps.push("unfinished checked");
        assert.equal(where.employeeId, "courier");
        assert.deepEqual(where.id, { not: "second" });
        assert.ok(where.status.in.includes("PICKED_UP"));
        assert.equal(where.createdAt, undefined, "age must not matter");
        return { id: "first" };
      },
      updateMany: async () => assert.fail("nothing may be accepted"),
    },
  });

  await assert.rejects(acceptDeliveryAssignment("user", "second"), { statusCode: 409 });
  assert.deepEqual(steps, ["courier locked", "unfinished checked"]);
});

test("an accepted delivery keeps the courier busy at any age, an unanswered offer only while recent", () => {
  const [accepted, offered] = busyCourierWhere().OR;
  assert.ok(accepted.status.in.includes("ACCEPTED") && accepted.status.in.includes("ARRIVING_DROPOFF"));
  assert.ok(!accepted.status.in.includes("DELIVERED"));
  assert.equal(accepted.createdAt, undefined);
  assert.equal(offered.status, "OFFERED");
  assert.ok(offered.createdAt.gte < new Date());
});
