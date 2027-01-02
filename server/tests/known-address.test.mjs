import assert from "node:assert/strict";
import { test } from "node:test";
import { addressFacts, knownAddress } from "../services/customer-service/utils/known-address.js";

const spot = { latitude: 47.9, longitude: 106.9 };
const row = (userId, address, metresNorth = 0) => ({ userId, address, latitude: spot.latitude + metresNorth / 111_195, longitude: spot.longitude });

test("estate, building, khoroo and door are read the way people write them", () => {
  const expected = { estate: "Тестийн өргөө хотхон", building: "12/3 байр", khoroo: 7, unit: "2-р орц, 45 тоот" };
  assert.deepEqual(addressFacts("Тест дүүрэг, 7-р хороо, Тестийн гудамж · Тестийн өргөө хотхон, 12/3 байр, 2-р орц, 45 тоот"), expected);
  assert.deepEqual(addressFacts("Тест дүүрэг 7р хороо Тестийн өргөө хотхон 12/3р байр · 2-р орц, 45 тоот"), expected);
  assert.deepEqual(addressFacts("test duureg 7r horoo mandal naran hothon 12/3r bair"), { estate: "Мандал наран хотхон", building: "12/3 байр", khoroo: 7, unit: "" });
});

test("building numbers get the spelling of the map", () => {
  for (const [written, building] of [["45 байр", "45-р байр"], ["45-р байр", "45-р байр"], ["45р байр", "45-р байр"], ["45а байр", "45А байр"], ["100-2 байр", "100/2 байр"], ["45 дугаар байр", "45-р байр"], ["12Б/3 bair", "12Б/3 байр"]]) {
    assert.equal(addressFacts(written).building, building, written);
  }
});

test("a door, a phone number or a place next to an estate is not a building or an estate", () => {
  assert.deepEqual(addressFacts("Тестийн гудамж, 45 тоот"), { estate: "", building: "", khoroo: null, unit: "" });
  assert.equal(addressFacts("99112233 байрны ард").building, "");
  assert.equal(addressFacts("Тест хотхоны эсрэг талд").estate, "");
  assert.equal(addressFacts(null).building, "");
});

test("the customer's own newest address at this spot is given back in full", () => {
  const rows = [
    row("me", "Тест дүүрэг, 7-р хороо · Тест хотхон, 12/3 байр, 45 тоот", 20),
    row("me", "Тест дүүрэг · 99-р байр, 1 тоот", 10),
  ];
  assert.deepEqual(knownAddress(rows, { userId: "me", ...spot }), { estate: "Тест хотхон", building: "12/3 байр", khoroo: 7, unit: "45 тоот", own: true });
});

test("an address far from here is not used", () => {
  assert.deepEqual(knownAddress([row("me", "Тест · 12/3 байр, 45 тоот", 90)], { userId: "me", ...spot }), { estate: "", building: "", khoroo: null, unit: "", own: false });
});

test("another customer's building counts only when two people agree, and never with the door", () => {
  const one = row("a", "Тест дүүрэг, 9-р хороо · Тест хотхон, 12/3 байр, 45 тоот", 10);
  assert.deepEqual(knownAddress([one, { ...one }], { userId: "me", ...spot }), { estate: "", building: "", khoroo: null, unit: "", own: false });
  const two = row("b", "ТЕСТ хотхон 12/3 байр · 3-р орц, 7 тоот", 15);
  assert.deepEqual(knownAddress([one, two], { userId: "me", ...spot }), { estate: "Тест хотхон", building: "12/3 байр", khoroo: null, unit: "", own: false });
});

test("of two agreed buildings the closer one is named", () => {
  const rows = [row("a", "12/3 байр", 35), row("b", "12/3 байр", 30), row("a", "12/4 байр", 5), row("c", "12/4 байр", 8)];
  assert.equal(knownAddress(rows, { userId: "me", ...spot }).building, "12/4 байр");
});
