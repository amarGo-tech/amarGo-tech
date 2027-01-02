import assert from "node:assert/strict";
import { test } from "node:test";
import { buildingName, buildingsAround } from "../services/customer-service/utils/official-address.js";

// A made-up state: outlines in metres from the position, with their numbers.
const spot = { latitude: 47.9, longitude: 106.9 };
const shrink = Math.cos(spot.latitude * Math.PI / 180);
const block = (x, y, width = 12, height = 40) => [[x, y], [x + width, y], [x + width, y + height], [x, y + height], [x, y]];
const covers = (outline, x, y) => outline.slice(1).filter(([bx, by], index) => {
  const [ax, ay] = outline[index];
  return ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay);
}).length % 2 === 1;
let made = 0;
function state(buildings, broken) {
  const asked = [];
  const known = buildings.map(([outline, number]) => ({ id: `test.${made += 1}`, outline, number }));
  const fetchImpl = async (url) => {
    const { host, searchParams } = new URL(url);
    asked.push(host);
    if (host === broken) return new Response("", { status: 500 });
    if (host === "nsdi.gov.mn") {
      const place = ([x, y]) => [spot.longitude + x / (111_195 * shrink), spot.latitude + y / 111_195];
      return Response.json({ features: known.map(({ id, outline }) => ({ id, geometry: { type: "MultiPolygon", coordinates: [[outline.map(place)]] } })) });
    }
    const x = (Number(searchParams.get("longitude")) - spot.longitude) * 111_195 * shrink;
    const y = (Number(searchParams.get("latitude")) - spot.latitude) * 111_195;
    const building = known.find(({ outline }) => covers(outline, x, y));
    return Response.json({ data: building
      ? [{ type: "street" }, { type: "address", buildings: [{ old_address_no: "999", is_selected: false }, { old_address_no: building.number, is_selected: true }] }]
      : [{ type: "street" }] });
  };
  return { fetchImpl, asked };
}

test("the number of the building at the position is found", async () => {
  const { fetchImpl } = state([[block(-6, -20), "12/3"], [block(40, -20), "12/4"]]);
  assert.deepEqual(await buildingsAround({ ...spot, accuracy: 10 }, fetchImpl), { building: "12/3 байр", nearby: [{ building: "12/3 байр", metres: 0 }] });
});

test("where the next building is within the error, the customer chooses", async () => {
  const { fetchImpl } = state([[block(-20, -20), "12/4"], [block(4, -20), "12/3"]]);
  assert.deepEqual(await buildingsAround({ ...spot, accuracy: 15 }, fetchImpl),
    { building: "", nearby: [{ building: "12/3 байр", metres: 4 }, { building: "12/4 байр", metres: 8 }] });
});

test("an unnumbered block at the position does not get the number of its neighbour", async () => {
  const { fetchImpl } = state([[block(-6, -20), ""], [block(22, -20), "12/4"]]);
  assert.deepEqual(await buildingsAround({ ...spot, accuracy: 15 }, fetchImpl), { building: "", nearby: [{ building: "12/4 байр", metres: 22 }] });
});

test("a block around a yard is asked about a point within its walls", async () => {
  const around = [[-5, -5], [55, -5], [55, 50], [43, 50], [43, 7], [7, 7], [7, 50], [-5, 50], [-5, -5]];
  const { fetchImpl } = state([[around, "45"]]);
  assert.equal((await buildingsAround({ ...spot, accuracy: 8 }, fetchImpl)).building, "45-р байр");
});

test("a garage next to the customer is not their building", async () => {
  const { fetchImpl, asked } = state([[block(-2, -2, 6, 6), "1"], [block(5, -20), "12/3"]]);
  assert.equal((await buildingsAround({ ...spot, accuracy: 10 }, fetchImpl)).building, "12/3 байр");
  assert.equal(asked.length, 2);
});

test("a building is asked about once", async () => {
  const { fetchImpl, asked } = state([[block(-6, -20), "12/3"]]);
  await buildingsAround({ ...spot, accuracy: 20 }, fetchImpl);
  assert.equal((await buildingsAround({ ...spot, accuracy: 10 }, fetchImpl)).building, "12/3 байр");
  assert.deepEqual(asked, ["nsdi.gov.mn", "address.gazar.gov.mn", "nsdi.gov.mn"]);
});

test("a rough position is not sent, and trouble means that no number is known", async () => {
  const nothing = { building: "", nearby: [] };
  const rough = state([[block(-6, -20), "12/3"]]);
  for (const accuracy of [182, NaN, undefined]) assert.deepEqual(await buildingsAround({ ...spot, accuracy }, rough.fetchImpl), nothing);
  assert.deepEqual(rough.asked, []);
  for (const broken of ["nsdi.gov.mn", "address.gazar.gov.mn"]) {
    assert.deepEqual(await buildingsAround({ ...spot, accuracy: 10 }, state([[block(-6, -20), "12/3"]], broken).fetchImpl), nothing);
  }
  assert.deepEqual(await buildingsAround({ ...spot, accuracy: 10 }, () => Promise.reject(new Error("offline"))), nothing);
});

test("numbers of the register are written like those of the map", () => {
  for (const [number, name] of [["25", "25-р байр"], ["12/3", "12/3 байр"], ["29\u00d0\u0090", "29А байр"], ["77 \u00d0\u0093", "77Г байр"], ["37\u00d0\u00b1", "37Б байр"], ["29а", "29А байр"], ["", ""], [null, ""], ["байхгүй", ""]]) {
    assert.equal(buildingName(number), name);
  }
});
