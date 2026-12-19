import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryPrice as clientPrice } from "../src/shared/deliveryPricing.ts";
import { deliveryPrice as serverPrice } from "../../server/services/customer-service/utils/delivery-pricing.js";

test("nearby prices start at 5k walking, 9k car and 7k moped", () => {
  for (const km of [0, 0.8, 3]) {
    assert.equal(clientPrice(km, "foot"), 5000);
    assert.equal(clientPrice(km, "car"), 9000);
    assert.equal(clientPrice(km, "bike"), 7000);
  }
});

test("walking caps at 10k, car scales, moped is their arithmetic mean", () => {
  for (const km of [3.1, 5, 8, 15, 50, 100]) {
    const foot = clientPrice(km, "foot");
    const car = clientPrice(km, "car");
    assert.ok(foot >= 5000 && foot <= 10000);
    assert.equal(car, 9000 + Math.ceil(km - 3) * 1000);
    assert.equal(clientPrice(km, "bike"), (foot + car) / 2);
    for (const type of ["foot", "car", "bike"]) {
      assert.equal(clientPrice(km, type), serverPrice(km, type));
    }
  }
});

test("distant or invalid GPS distances cannot produce payable quotes", () => {
  for (const km of [100.1, 8500, NaN, Infinity, -1]) {
    for (const type of ["foot", "car", "bike"]) {
      assert.equal(clientPrice(km, type), null);
      assert.equal(serverPrice(km, type), null);
    }
  }
});
