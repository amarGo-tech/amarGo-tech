import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { describeCityPoint, fetchCityAddress } from "../src/shared/cityAddress.ts";

// A cell whose south-west corner is 47.90, 106.875. One building, a school
// 100 m east of it and a street along its south side.
const square = (x, y, size) => [x, y, x + size, y, x + size, y + size, x, y + size, x, y];
const cell = {
  districts: ["", "Тест дүүрэг"],
  streets: ["Тестийн гудамж"],
  roads: [[0, [0, 980, 3000, 980]]],
  buildings: [["12-р байр", -1, 1, square(1000, 1000, 20)]],
  places: [["44-р сургууль", 0, 1, square(1120, 1000, 40)]],
};
const metresPerDegree = 111_195;
const at = (x, y, accuracy = 10) => ({
  latitude: 47.9 + y / metresPerDegree,
  longitude: 106.875 + x / (metresPerDegree * Math.cos(47.9 * Math.PI / 180)),
  accuracy,
});
const signal = new AbortController().signal;

test("a fix inside a building names the street, the building and the landmark", () => {
  assert.equal(describeCityPoint(cell, at(1010, 1010)),
    "Тестийн гудамж, 12-р байр, 44-р сургуулийн ойролцоо, Тест дүүрэг, Улаанбаатар");
});

test("a building that is only close is not given as the address itself", () => {
  assert.equal(describeCityPoint(cell, at(1070, 1100)),
    "Тестийн гудамж, 12-р байр, 44-р сургууль хоёрын ойролцоо, Тест дүүрэг, Улаанбаатар");
  assert.equal(describeCityPoint({ ...cell, places: [] }, at(1070, 1100)),
    "Тестийн гудамж, 12-р байрны ойролцоо, Тест дүүрэг, Улаанбаатар");
});

test("with nothing close, the side and the distance from the nearest place are given", () => {
  assert.equal(describeCityPoint({ ...cell, buildings: [] }, at(1140, 1540)),
    "44-р сургуулийн хойд талд 500 м, Тест дүүрэг, Улаанбаатар");
});

test("a rough fix names the neighbourhood, never a street or a building", () => {
  assert.equal(describeCityPoint(cell, at(1010, 1010, 1500)), "44-р сургуулийн ойролцоо, Тест дүүрэг, Улаанбаатар");
});

test("nothing is invented far away from everything that is mapped", () => {
  assert.equal(describeCityPoint({ ...cell, roads: [] }, at(1000, 5000)), "");
});

test("the lookup asks only for a file of this site, without the customer's coordinates", async () => {
  const asked = [];
  const text = await fetchCityAddress(at(1010, 1010), signal, async (url) => {
    asked.push(url);
    return Response.json(cell);
  });
  assert.match(text, /^Тестийн гудамж, 12-р байр/);
  assert.deepEqual(asked, ["/address/958-1425.json"]);
});

test("outside the mapped area the site answers with its start page, which is not an address", async () => {
  const page = async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
  assert.equal(await fetchCityAddress({ latitude: 49.4867, longitude: 105.9228 }, signal, page), "");
});

test("the published files know a well-known place", () => {
  const folder = new URL("../public/address/", import.meta.url);
  const files = readdirSync(folder);
  assert.ok(files.length > 20);
  for (const file of files) {
    const { districts, streets, buildings, places, roads } = JSON.parse(readFileSync(new URL(file, folder), "utf8"));
    assert.ok(buildings.every(([name, street, district]) => name && street < streets.length && districts[district] !== undefined), file);
    assert.ok([...buildings, ...places, ...roads].every((item) => item.at(-1).length >= 2 && item.at(-1).every(Number.isInteger)), file);
  }
  const centre = new URL("958-1425.json", folder);
  assert.ok(existsSync(centre));
  const text = describeCityPoint(JSON.parse(readFileSync(centre, "utf8")), { latitude: 47.9168, longitude: 106.906, accuracy: 10 });
  assert.match(text, /өргөн чөлөө, .*Улсын их дэлгүүр.*, Чингэлтэй дүүрэг, Улаанбаатар$/);
});
