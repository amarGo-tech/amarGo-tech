import assert from "node:assert/strict";
import { test } from "node:test";
import { errorHandler } from "../services/store-service/middlewares/error-handler.middleware.js";

function handle(error) {
  let body;
  const response = { status: () => response, json: (value) => { body = value; } };
  errorHandler(error, {}, response, () => {});
  return body;
}

test("QPay failures reach the user, other server errors stay generic", (t) => {
  t.mock.method(console, "error", () => {});
  const message = "QPay нэвтрэлт амжилтгүй (401).";
  assert.equal(handle(Object.assign(new Error(message), { code: "QPAY_AUTH_ERROR", statusCode: 502 })).message, message);
  assert.doesNotMatch(handle(new Error("password=secret")).message, /secret/);
});
