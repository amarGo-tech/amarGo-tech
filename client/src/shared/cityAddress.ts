import type { DeliveryLocation } from "./deliveryLocation";

// The files are written by scripts/build-address-map.mjs, one per map cell.
// Shapes are x,y pairs in metres from the south-west corner of the cell: a
// point, a line, or a closed outline.
type Shape = number[];
export type CityCell = {
  districts: string[];
  streets: string[];
  roads: Array<[street: number, shape: Shape]>;
  buildings: Array<[name: string, street: number, district: number, shape: Shape]>;
  places: Array<[name: string, handicap: number, district: number, shape: Shape]>;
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

// Street, building and best known landmark around a GPS fix, most exact first.
export function describeCityPoint(cell: CityCell, location: DeliveryLocation) {
  const { x, y } = cellOf(location);
  const accuracy = location.accuracy ?? 0;
  const building = nearest(cell.buildings, x, y);
  const landmark = nearest(cell.places, x, y, ([, handicap]) => handicap);
  const road = nearest(cell.roads, x, y);
  const district = cell.districts[(building && (!landmark || building.metres < landmark.metres) ? building : landmark)?.item[2] ?? 0];

  const parts: string[] = [];
  const closeBuilding = building && building.metres <= 150;
  // "Ривер гарден, 12-р байр" already names the estate.
  const closeLandmark = landmark && landmark.score <= 250 && !(closeBuilding && building.item[0].startsWith(landmark.item[0])) ? landmark : undefined;
  // Next door is certain only as far as the fix itself is.
  const atBuilding = closeBuilding && accuracy <= 50 && building.metres <= Math.max(15, Math.min(accuracy, 30));
  // A rough fix (a laptop, say) only says which neighbourhood this is.
  if (accuracy <= 500) {
    const ownStreet = closeBuilding ? cell.streets[building.item[1]] : undefined;
    const street = ownStreet ?? (road && road.metres <= 200 ? cell.streets[road.item[0]] : undefined);
    if (street) parts.push(street);
    if (atBuilding) parts.push(building.item[0]);
    else if (closeBuilding) parts.push(closeLandmark ? `${building.item[0]}, ${closeLandmark.item[0]} хоёрын ойролцоо` : nearPhrase(building.item[0]));
  }
  if (closeLandmark) {
    if (atBuilding || !closeBuilding || accuracy > 500) parts.push(nearPhrase(closeLandmark.item[0]));
  } else if (!closeBuilding) {
    const anchor = building && (!landmark || building.metres < landmark.metres) ? building : landmark;
    if (anchor && anchor.metres <= 2000) {
      parts.push(accuracy <= 500 ? awayPhrase(anchor.item[0], anchor.item[3], anchor.metres, x, y) : nearPhrase(anchor.item[0]));
    }
  }
  if (!parts.length) return "";
  return [...new Set([...parts, district, "Улаанбаатар"])].filter(Boolean).join(", ");
}

// Empty outside the city, where no file was published.
export async function fetchCityAddress(location: DeliveryLocation, signal: AbortSignal, fetchImpl: typeof fetch = fetch) {
  const response = await fetchImpl(cellOf(location).file, { signal });
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("json")) return "";
  return describeCityPoint(await response.json() as CityCell, location);
}
