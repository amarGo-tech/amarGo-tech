import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { describeCityPoint, fetchCityCell, namesBuilding, nearbyBuildings } from "../src/shared/cityAddress.ts";

// A cell whose south-west corner is 47.90, 106.875. One building, a school
// 100 m east of it and a street along its south side.
const square = (x, y, size) => [x, y, x + size, y, x + size, y + size, x, y + size, x, y];
const cell = {
  streets: ["Тестийн гудамж"],
  roads: [[0, [0, 980, 3000, 980]]],
  buildings: [["12-р байр", -1, square(1000, 1000, 20)]],
  places: [["44-р сургууль", 0, square(1120, 1000, 40)]],
  estates: [],
  khoroos: [["Тест", 7, square(0, 0, 2000)], ["Тест", 8, square(0, 2020, 2000)]],
};
const metresPerDegree = 111_195;
const at = (x, y, accuracy = 10) => ({
  latitude: 47.9 + y / metresPerDegree,
  longitude: 106.875 + x / (metresPerDegree * Math.cos(47.9 * Math.PI / 180)),
  accuracy,
});
const signal = new AbortController().signal;

test("a fix inside a building gives district, khoroo, street, building and landmark", () => {
  assert.equal(describeCityPoint(cell, at(1010, 1010)),
    "Тест дүүрэг, 7-р хороо, Тестийн гудамж, 12-р байр, 44-р сургуулийн ойролцоо");
});

test("the number of a building that is only close is not given as the customer's own", () => {
  assert.equal(describeCityPoint(cell, at(1070, 1100)),
    "Тест дүүрэг, 7-р хороо, Тестийн гудамж, 44-р сургуулийн ойролцоо");
  assert.equal(describeCityPoint({ ...cell, places: [] }, at(1070, 1100)),
    "Тест дүүрэг, 7-р хороо, Тестийн гудамж, 12-р байрны ойролцоо");
});

test("between two buildings no number is given, but both are offered", () => {
  const two = { ...cell, buildings: [["12-р байр", -1, square(1000, 1000, 20)], ["14-р байр", -1, square(1030, 1000, 20)]] };
  const between = at(1022, 1010, 15);
  assert.equal(describeCityPoint(two, between), "Тест дүүрэг, 7-р хороо, Тестийн гудамж, 44-р сургуулийн ойролцоо");
  assert.deepEqual(nearbyBuildings(two, between), ["12-р байр", "14-р байр"]);
  assert.match(describeCityPoint(two, at(1005, 1010, 15)), /, 12-р байр,/);
});

test("the numbers of the state and of the map are offered together, the closest first", () => {
  const named = { ...cell, buildings: [["Тест гарден, 12-р байр", -1, square(1000, 1000, 20)]] };
  const registered = [{ building: "12/3 байр", metres: 2 }, { building: "12-р байр", metres: 6 }, { building: "16А байр", metres: 18 }];
  assert.deepEqual(nearbyBuildings(named, at(1027, 1010, 15), registered), ["12/3 байр", "Тест гарден, 12-р байр", "16А байр"]);
  assert.deepEqual(nearbyBuildings(null, at(1027, 1010, 15), registered), ["12/3 байр", "12-р байр", "16А байр"]);
  assert.deepEqual(nearbyBuildings(named, at(1027, 1010, 182), registered), []);
});

test("what customers wrote here before completes the address where the map has no number", () => {
  assert.equal(describeCityPoint(cell, at(1070, 1100), { estate: "Тест хотхон", building: "12/3 байр", khoroo: null }),
    "Тест дүүрэг, 7-р хороо, Тестийн гудамж, Тест хотхон, 12/3 байр");
  assert.equal(describeCityPoint(cell, at(1010, 1010), { estate: "Тест хотхон", building: "", khoroo: 9 }),
    "Тест дүүрэг, 9-р хороо, Тестийн гудамж, Тест хотхон, 12-р байр");
  assert.equal(describeCityPoint(cell, at(1010, 1010), { estate: "", building: "", khoroo: null }), describeCityPoint(cell, at(1010, 1010)));
});

test("inside an estate its name is part of the address", () => {
  const withEstate = { ...cell, estates: [["Өргөө хотхон", square(900, 900, 300)]], places: [["Өргөө хотхон", 30, square(900, 900, 300)]] };
  assert.equal(describeCityPoint(withEstate, at(1070, 1100)), "Тест дүүрэг, 7-р хороо, Тестийн гудамж, Өргөө хотхон");
  assert.equal(describeCityPoint(withEstate, at(1010, 1010)), "Тест дүүрэг, 7-р хороо, Тестийн гудамж, Өргөө хотхон, 12-р байр");
});

test("between two khoroo borders the closer one counts", () => {
  assert.match(describeCityPoint(cell, at(1000, 2005)), /7-р хороо/);
  assert.match(describeCityPoint(cell, at(1000, 2016)), /8-р хороо/);
});

test("with nothing close, the side and the distance from the nearest place are given", () => {
  assert.equal(describeCityPoint({ ...cell, buildings: [] }, at(1140, 1540)),
    "Тест дүүрэг, 7-р хороо, 44-р сургуулийн хойд талд 500 м");
});

test("a rough fix names the neighbourhood, never a khoroo, a street or a building", () => {
  assert.equal(describeCityPoint(cell, at(1010, 1010, 1500)), "Тест дүүрэг, 44-р сургуулийн ойролцоо");
});

test("nothing is invented far away from everything that is mapped", () => {
  assert.equal(describeCityPoint({ ...cell, roads: [] }, at(1000, 5000)), "");
});

test("an address beside a building does not name the customer's building", () => {
  for (const text of ["Тестийн гудамж, 12-р байр, 44-р сургуулийн ойролцоо", "12/3 байр, 45 тоот", "Хайрхан 4 гудамж, 123 тоот"]) assert.ok(namesBuilding(text), text);
  for (const text of ["", "Тестийн гудамж, 12-р байрны ойролцоо", "Тест дүүрэг, 7-р хороо"]) assert.ok(!namesBuilding(text), text);
  for (const unit of ["Тест хотхон 12/3 байр 45 тоот", "12/3-р байр, 2-р орц", "12/3r bair"]) assert.ok(namesBuilding("", unit), unit);
  for (const unit of ["2-р орц 3 давхар 45 тоот", "45", "12-р байрны ард"]) assert.ok(!namesBuilding("Тестийн гудамж", unit), unit);
});

test("the lookup asks only for a file of this site, without the customer's coordinates", async () => {
  const asked = [];
  const answer = await fetchCityCell(at(1010, 1010), signal, async (url) => {
    asked.push(url);
    return Response.json(cell);
  });
  assert.deepEqual(answer, cell);
  assert.deepEqual(asked, ["/address/958-1425.json"]);
});

test("outside the mapped area the site answers with its start page, which is not an address", async () => {
  const page = async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } });
  assert.equal(await fetchCityCell({ latitude: 49.4867, longitude: 105.9228 }, signal, page), null);
});

test("the published files know a well-known place", () => {
  const folder = new URL("../public/address/", import.meta.url);
  const files = readdirSync(folder);
  assert.ok(files.length > 20);
  const khoroos = new Set();
  for (const file of files) {
    const cell = JSON.parse(readFileSync(new URL(file, folder), "utf8"));
    assert.ok(cell.buildings.every(([name, street]) => name && street < cell.streets.length), file);
    assert.ok([...cell.buildings, ...cell.places, ...cell.roads, ...cell.khoroos].every((item) => item.at(-1).length >= 2 && item.at(-1).every(Number.isInteger)), file);
    for (const [district, number] of cell.khoroos) khoroos.add(`${district} ${number}`);
  }
  assert.ok(khoroos.size > 180, `${khoroos.size} khoroos`);
  const centre = new URL("958-1425.json", folder);
  assert.ok(existsSync(centre));
  const text = describeCityPoint(JSON.parse(readFileSync(centre, "utf8")), { latitude: 47.9168, longitude: 106.906, accuracy: 10 });
  assert.match(text, /^Чингэлтэй дүүрэг, 3-р хороо, .*өргөн чөлөө, .*Улсын их дэлгүүр/);
});
