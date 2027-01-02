import type { DeliveryLocation } from "./deliveryLocation";

// The files are written by scripts/build-address-map.mjs, one per map cell.
// Shapes are x,y pairs in metres from the south-west corner of the cell: a
// point, a line, or a closed outline.
type Shape = number[];
export type CityCell = {
  streets: string[];
  roads: Array<[street: number, shape: Shape]>;
  buildings: Array<[name: string, street: number, shape: Shape]>;
  places: Array<[name: string, handicap: number, shape: Shape]>;
  estates: Array<[name: string, shape: Shape]>;
  khoroos: Array<[district: string, number: number, shape: Shape]>;
};

const cellLat = 0.05;
const cellLon = 0.075;
const metresPerDegree = 111_195;
const shrink = Math.cos(47.9 * Math.PI / 180);

function cellOf(location: DeliveryLocation) {
  const row = Math.floor(location.latitude / cellLat);
  const column = Math.floor(location.longitude / cellLon);
  return {
    file: `/address/${row}-${column}.json`,
    x: (location.longitude - column * cellLon) * shrink * metresPerDegree,
    y: (location.latitude - row * cellLat) * metresPerDegree,
  };
}

// Zero anywhere inside an outline.
function metresTo(shape: Shape, x: number, y: number) {
  const last = shape.length - 2;
  const closed = last > 4 && shape[0] === shape[last] && shape[1] === shape[last + 1];
  let metres = Math.hypot(shape[0] - x, shape[1] - y);
  let inside = false;
  for (let index = 2; index <= last; index += 2) {
    const [ax, ay, bx, by] = [shape[index - 2], shape[index - 1], shape[index], shape[index + 1]];
    const length = (bx - ax) ** 2 + (by - ay) ** 2;
    const along = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
    metres = Math.min(metres, Math.hypot(ax + along * (bx - ax) - x, ay + along * (by - ay) - y));
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return closed && inside ? 0 : metres;
}

// Possessive forms of the words these names end in.
const genitive: Record<string, string> = {
  байр: "байрны", тоот: "тоотын", хотхон: "хотхоны", хороолол: "хорооллын", цамхаг: "цамхгийн", ордон: "ордны",
  сургууль: "сургуулийн", цэцэрлэг: "цэцэрлэгийн", коллеж: "коллежийн", академи: "академийн", эмнэлэг: "эмнэлгийн",
  зах: "захын", дэлгүүр: "дэлгүүрийн", маркет: "маркетын", супермаркет: "супермаркетын", төв: "төвийн", банк: "банкны",
  буудал: "буудлын", штс: "ШТС-ийн", сан: "сангийн", театр: "театрын", музей: "музейн", сүм: "сүмийн", хийд: "хийдийн",
  хэлтэс: "хэлтсийн", захиргаа: "захиргааны", цогцолбор: "цогцолборын", өэмт: "ӨЭМТ-ийн",
};

const possessive = (name: string) => {
  const [, start, word] = /^(.*?)([^\s-]+)$/.exec(name) ?? ["", "", name];
  const form = genitive[word.toLowerCase()];
  return form && `${start}${form}`;
};

// "44-р сургууль" -> "44-р сургуулийн ойролцоо". After any other word "орчим"
// says the same and needs no ending.
export function nearPhrase(name: string) {
  const owner = possessive(name);
  return owner ? `${owner} ойролцоо` : `${name} орчим`;
}

const sides = ["зүүн", "зүүн хойд", "хойд", "баруун хойд", "баруун", "баруун урд", "урд", "зүүн урд"];

// "44-р сургуулийн зүүн талд 180 м", for places with nothing closer.
function awayPhrase(name: string, shape: Shape, metres: number, x: number, y: number) {
  const points = shape.length / 2;
  const middleX = shape.reduce((sum, value, index) => index % 2 ? sum : sum + value, 0) / points;
  const middleY = shape.reduce((sum, value, index) => index % 2 ? sum + value : sum, 0) / points;
  const side = sides[Math.round(Math.atan2(y - middleY, x - middleX) / (Math.PI / 4) + 8) % 8];
  const distance = metres < 995 ? `${Math.round(metres / 10) * 10} м` : `${(metres / 1000).toFixed(1)} км`;
  return `${possessive(name) ?? `${name}, түүний`} ${side} талд ${distance}`;
}

function nearest<T extends unknown[]>(items: T[], x: number, y: number, handicap: (item: T) => number = () => 0) {
  let best: { item: T; metres: number; score: number } | undefined;
  for (const item of items) {
    const metres = metresTo(item[item.length - 1] as Shape, x, y);
    const score = metres + handicap(item);
    if (!best || score < best.score) best = { item, metres, score };
  }
  return best;
}

// What customers wrote at this spot before, and the building numbers of the
// state; see known-address.js and official-address.js of the customer service.
export type KnownAddress = {
  estate: string;
  building: string;
  khoroo: number | null;
  nearby?: Array<{ building: string; metres: number }>;
};

// The mapped buildings that have a number, closest first.
const numberedBuildings = (cell: CityCell, x: number, y: number, reach: number) => cell.buildings
  .map(([building, , shape]) => ({ building, metres: metresTo(shape, x, y) }))
  .filter(({ metres }) => metres <= reach)
  .sort((a, b) => a.metres - b.metres);

// The number of a building is given as the customer's own only when no other
// building could be meant: a neighbour's number is worse than none.
function certainBuilding(cell: CityCell, x: number, y: number, accuracy: number) {
  if (accuracy > 50) return "";
  const [closest, ...others] = numberedBuildings(cell, x, y, 60);
  const next = others.find(({ building }) => building !== closest.building);
  return closest?.metres <= 5 && (next?.metres ?? Infinity) - closest.metres >= accuracy ? closest.building : "";
}

// Otherwise the customer chooses from these.
export function nearbyBuildings(cell: CityCell | null, location: DeliveryLocation, registered: KnownAddress["nearby"] = []) {
  const accuracy = location.accuracy ?? 0;
  if (accuracy > 50) return [];
  const { x, y } = cellOf(location);
  const mapped = cell ? numberedBuildings(cell, x, y, Math.max(20, Math.min(accuracy * 1.5, 45))) : [];
  const choices = new Map<string, string>();
  for (const { building } of [...registered, ...mapped].sort((a, b) => a.metres - b.metres)) {
    // "Ривер гарден, 12-р байр" and "12-р байр" are the same; the longer name says more.
    const number = building.split(", ").at(-1)!.toUpperCase().replace(/-Р|БАЙР|\s/g, "");
    if (building.length > (choices.get(number)?.length ?? 0)) choices.set(number, building);
  }
  return [...choices.values()].slice(0, 4);
}

// "Баянзүрх дүүрэг, 16-р хороо, Дандар баатарын гудамж, 38А байр". Without a
// building number at this spot, the best known place beside it is named.
export function describeCityPoint(cell: CityCell, location: DeliveryLocation, known?: KnownAddress) {
  const { x, y } = cellOf(location);
  const accuracy = location.accuracy ?? 0;
  const building = nearest(cell.buildings, x, y);
  const landmark = nearest(cell.places, x, y, ([, handicap]) => handicap);
  const road = nearest(cell.roads, x, y);
  // Neighbouring borders do not meet exactly; in a gap the closest one counts.
  const khoroo = nearest(cell.khoroos, x, y);

  const near: string[] = [];
  // A rough fix (a laptop, say) only says which neighbourhood this is.
  const rough = accuracy > 500;
  const buildingName = known?.building || certainBuilding(cell, x, y, accuracy);
  if (!rough) {
    const ownStreet = building && building.metres <= 150 ? cell.streets[building.item[1]] : undefined;
    const street = ownStreet ?? (road && road.metres <= 200 ? cell.streets[road.item[0]] : undefined);
    if (street) near.push(street);
  }
  const ownEstate = rough ? undefined : cell.estates.find(([, shape]) => metresTo(shape, x, y) === 0)?.[0];
  const estate = known?.estate || ownEstate || "";
  // "Ривер гарден, 12-р байр" already names the estate.
  if (estate && !buildingName.toLowerCase().includes(estate.toLowerCase().split(" ")[0])) near.push(estate);
  if (buildingName) near.push(buildingName);

  if (!known?.building && !known?.estate) {
    if (landmark && landmark.score <= 250) {
      if (landmark.item[0] !== estate && !buildingName.startsWith(landmark.item[0])) near.push(nearPhrase(landmark.item[0]));
    } else if (!buildingName && !estate) {
      const anchor = building && (!landmark || building.metres < landmark.metres) ? building : landmark;
      if (anchor && anchor.metres <= 2000) {
        near.push(rough || anchor.metres <= 150 ? nearPhrase(anchor.item[0]) : awayPhrase(anchor.item[0], anchor.item[2], anchor.metres, x, y));
      }
    }
  }
  if (!near.length) return "";
  const area = khoroo && khoroo.metres <= 100
    ? [`${khoroo.item[0]} дүүрэг`, accuracy <= 300 ? `${known?.khoroo ?? khoroo.item[1]}-р хороо` : ""]
    : [];
  return [...new Set([...area, ...near])].filter(Boolean).join(", ");
}

// Whether an address says which building it is, not only what is beside it. In
// the field for entrance and door, a door alone does not.
export const namesBuilding = (address: string, unit = "") => /(?:байр|тоот)(?=\s*(?:,|$))/i.test(address)
  || /\d\S*\s*(?:байр|bair)(?![a-zа-яөүё])/i.test(unit);

// Nothing outside the city, where no file was published.
export async function fetchCityCell(location: DeliveryLocation, signal: AbortSignal, fetchImpl: typeof fetch = fetch) {
  const response = await fetchImpl(cellOf(location).file, { signal });
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return null;
  return await response.json() as CityCell;
}
