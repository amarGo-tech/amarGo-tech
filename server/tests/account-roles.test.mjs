import assert from "node:assert/strict";
import { test } from "node:test";
import { findAccountForNewRole, missingContact } from "../src/platform/auth/account-roles.js";
import { hashPassword } from "../src/platform/auth/credentials.js";

const account = { id: "u1", email: "a@gmail.com", phone: "99112233", status: "ACTIVE", passwordHash: hashPassword("Passw0rd!") };
const prismaWith = (...users) => ({ user: { findMany: async () => users } });
const request = { email: "a@gmail.com", phone: "99112233", password: "Passw0rd!" };

test("an unused Gmail and phone create a new account", async () => {
  assert.equal(await findAccountForNewRole(prismaWith(), request), null);
});

test("the account password adds another role to the same account", async () => {
  assert.equal(await findAccountForNewRole(prismaWith(account), request), account);
});

test("a wrong password, another Gmail, two accounts or a disabled account are refused", async () => {
  const refused = { statusCode: 409 };
  await assert.rejects(findAccountForNewRole(prismaWith(account), { ...request, password: "Wrong0ne!" }), refused);
  await assert.rejects(findAccountForNewRole(prismaWith(account), { ...request, email: "b@gmail.com" }), refused);
  await assert.rejects(findAccountForNewRole(prismaWith(account, { ...account, id: "u2" }), request), refused);
  await assert.rejects(findAccountForNewRole(prismaWith({ ...account, status: "DELETED" }), request), refused);
});

test("only missing contact fields are filled in", () => {
  assert.deepEqual(missingContact({ email: null, phone: "1" }, request), { email: "a@gmail.com" });
});
