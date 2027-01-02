// Builds public/address/*.json: the streets, buildings and landmarks checkout
// uses to turn a GPS fix into an address (src/shared/cityAddress.ts).
// Publishing them with the app means no outside service is asked about a
// customer's position, and the answer does not depend on one being up.
//
//   node scripts/build-address-map.mjs [folder that keeps the download]
//
// Data: © OpenStreetMap contributors, ODbL. Khoroo borders: khoroo-map, 0BSD.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const download = path.resolve(process.argv[2] ?? path.join(tmpdir(), "address-map"));
const output = fileURLToPath(new URL("../public/address/", import.meta.url));
const city = "47.80,106.60,48.05,107.25";
const cellLat = 0.05;
const cellLon = 0.075;
const marginM = 500;
const metresPerDegree = 111_195;

// ---------------------------------------------------------------- download

const landmarkKinds = "^(school|kindergarten|university|college|hospital|marketplace)$";
const queries = {
  roads: `[bbox:${city}];way[highway][name];out tags geom;`,
  buildings: `[bbox:${city}];(nwr["addr:housenumber"];nwr["addr:housename"];nwr[building][name];);out tags geom;`,
  pois: `[bbox:${city}];(nwr[amenity][name];nwr[shop][name];nwr[leisure][name];nwr[tourism][name];nwr[healthcare][name];nwr[highway=bus_stop][name];nwr[railway=station][name];);out tags center;`,
  areas: `[bbox:${city}];(wr[place][name];wr[landuse][name];nwr[amenity~"${landmarkKinds}"][name];nwr[shop=mall][name];);out tags geom;`,
};
// OpenStreetMap has no khoroo borders. These are the 204 khoroos of today; where
// the map writes a khoroo on a building, they agree except for split khoroos.
const khorooBorders = "https://raw.githubusercontent.com/Tuvshin-Level/khoroo-map/bb1bf18f27e57d7a5aa7fe6d4a17234b40e162c1/khoroos.json";

async function load(name) {
  const file = path.join(download, `${name}.json`);
  for (let attempt = 1; !existsSync(file); attempt += 1) {
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "User-Agent": "address-map-builder/1.0" },
      body: new URLSearchParams({ data: `[out:json][timeout:180]${queries[name]}` }),
    });
    if (response.ok) {
      mkdirSync(download, { recursive: true });
      writeFileSync(file, await response.text());
    } else if (attempt === 6 || ![429, 504].includes(response.status)) {
      throw new Error(`${name}: the map server answered ${response.status}`);
    } else {
      await new Promise((done) => setTimeout(done, 15_000));
    }
  }
  return JSON.parse(readFileSync(file, "utf8")).elements;
}

async function loadKhoroos() {
  const file = path.join(download, "khoroos.json");
  if (!existsSync(file)) {
    const response = await fetch(khorooBorders);
    if (!response.ok) throw new Error(`khoroos: the server answered ${response.status}`);
    mkdirSync(download, { recursive: true });
    writeFileSync(file, await response.text());
  }
  return JSON.parse(readFileSync(file, "utf8"));
}

// ------------------------------------------------------------------- names

const clean = (value = "") => value
  // Names are often followed by the traditional script and invisible marks.
  .replace(/[\u1800-\u18AF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
  .replace(/Y(?=[а-яөү])/g, "Ү")
  // Misspelled on the map.
  .replace(/Оьвот/g, "Овоот")
  .replace(/ороололын/g, "орооллын")
  .replace(/\s+/g, " ")
  .trim();
const isMongolian = (value) => /[а-яөүё]{3}/i.test(value) && !/[Α-ω\\]/.test(value);

const streetWord = /гудамж|гудам\b|зам\b|зам$|чөлөө|тойруу|тойрог|талбай|хороолол|хотхон/i;
const notStreet = /гүүр|гарц|тунн?ел|явган|туслах|зогсоол|буудал|сувилал| - |улаанбаатар|үйлдвэр$|^(гудамжны|дунд|доторх|хорооллын дунд) зам$|^үсан сан$|^усан сан$/i;

function streetName(raw) {
  const name = clean(raw);
  if (!isMongolian(name) || notStreet.test(name) || name.length > 45) return null;
  if (streetWord.test(name)) return name;
  // "Алтай-5" is how the signs in the ger districts read.
  return /\d/.test(name) ? `${name} гудамж` : null;
}

const streetKey = (name) => name.toLowerCase().replace(/тайваны/g, "тайвны").replace(/гудамж|[^а-яөүё\d]/g, "");

// The same street is spelled in several ways; the most common one is used.
function createStreetList(names) {
  const spellings = new Map();
  for (const name of names) {
    const key = streetKey(name);
    const counts = spellings.get(key) ?? spellings.set(key, new Map()).get(key);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const best = new Map([...spellings].map(([key, counts]) => [key, [...counts].sort((a, b) => b[1] - a[1])[0][0]]));
  return (name) => best.get(streetKey(name)) ?? name;
}

const houseKinds = new Set(["house", "ger", "detached", "semidetached_house", "cabin", "hut", "bungalow", "terrace"]);
const homeKinds = new Set(["apartments", "residential", "dormitory"]);
const letter = "[а-яөүёa-z]";

// "44" -> "44-р байр", "44а" -> "44А байр", "44-2" -> "44/2 байр"; a plot in a
// ger district is a "тоот".
function buildingName(raw, { plot, home }) {
  let text = clean(raw).replace(/^№\s*/, "");
  if (/дүүрэг|хороо(?!лол)|[бс]здн?\b|\bхороо/i.test(text)) {
    text = new RegExp(`\\d+${letter}?(?:\\s*-?\\s*р)?\\s*байр`, "i").exec(text)?.[0] ?? "";
  }
  if (!/\d/.test(text) || text.length > 40) return null;
  const noun = plot ? "тоот" : "байр";
  const bare = text
    .replace(/^(?:орон )?байр\s*/i, "")
    .replace(/\s*(?:-\s*)?(?:р|r|дугаар|дүгээр)?\.?\s*(?:байр|bair|баир|тоот)$/i, "")
    .trim();
  let match = /^(\d{1,4})(?:\s*-?\s*[рr])?$/i.exec(bare);
  if (match) return plot ? `${match[1]} тоот` : `${match[1]}-р байр`;
  match = new RegExp(`^(\\d{1,4})\\s*-?\\s*(${letter})$`, "i").exec(bare);
  if (match) return `${match[1]}${match[2].toUpperCase()} ${noun}`;
  match = new RegExp(`^(\\d{1,4}${letter}?)\\s*[/\\\\-]\\s*(\\d{1,4}${letter}?)$`, "i").exec(bare);
  if (match) return `${match[1].toUpperCase()}/${match[2].toUpperCase()} ${noun}`;
  match = new RegExp(`^(${letter}{1,2})[\\s-]?(\\d{1,4})$`, "i").exec(bare);
  if (match) return `${match[1].toUpperCase()}${match[2]} ${noun}`;
  // "Саруул тэнгэр 104-р байр" already says everything.
  return /байр/i.test(text) || home ? text : null;
}

const nounByKind = {
  school: "сургууль", kindergarten: "цэцэрлэг", university: "их сургууль", college: "коллеж", hospital: "эмнэлэг",
  clinic: "эмнэлэг", marketplace: "зах", bank: "банк", fuel: "ШТС", pharmacy: "эмийн сан", bus_stop: "автобусны буудал",
  mall: "худалдааны төв", department_store: "худалдааны төв", supermarket: "дэлгүүр", convenience: "дэлгүүр",
  hotel: "зочид буудал", theatre: "театр", cinema: "кино театр", library: "номын сан", museum: "музей",
  place_of_worship: "сүм", station: "буудал", police: "цагдаагийн хэлтэс", townhall: "захиргаа",
};
const wellKnown = new Set(["school", "kindergarten", "university", "college", "hospital", "marketplace", "mall", "department_store", "theatre", "cinema", "museum", "library"]);
const familiar = new Set(["bus_stop", "bank", "fuel", "clinic", "station", "police", "townhall", "hotel"]);
const everydayShop = new Set(["supermarket", "convenience", "pharmacy"]);
const ownNoun = /өэмт|сургууль|лицей|лаборатори|цэцэрлэг|ясли|коллеж|институт|академи|эмнэлэг|клиник|төв|зах$|захын|банк|штс|колонк|эмийн сан|фарм|буудал|дэлгүүр|маркет|мухлаг|түц|хотхон|хороолол|цогцолбор|театр|номын сан|музей|сүм|хийд|ордон|цамхаг|таун|плаза|хэлтэс|яам|газар|school|kindergarten|university|college|hospital|clinic|center|centre|market|mall|shop|store|plaza|tower|hotel|bank|station/i;
const anyShop = /^(хүнсний )?(дэлгүүр|мухлаг|маркет|түц)$|^(мини|mini)[ -]?(маркет|market)$|^(эмийн сан|супермаркет|supermarket|сургууль|цэцэрлэг|эмнэлэг|банк|зах|үсчин|гоо сайхан|цайны газар|зоогийн газар|гуанз|авто ?угаалга|авто ?засвар|дугуй засвар|гутал засвар|штс|зогсоол|parking|car ?wash|пүүз|спорт ?заал|заал|худалдааны төв|ресторан|кафе|cafe|караоке|барилгын материал(ын дэлгүүр)?)$/i;
const notLandmark = new Set(["atm", "parking", "parking_entrance", "toilets", "bench", "waste_basket", "car_repair", "car_wash", "car", "vending_machine", "pitch", "playground", "swimming_pool"]);

function landmarkName(tags) {
  const kind = tags.highway === "bus_stop" ? "bus_stop" : tags.railway ?? tags.amenity ?? tags.healthcare ?? tags.shop ?? tags.tourism ?? tags.leisure ?? "";
  const name = clean(tags["name:mn"] ?? tags.name);
  if (notLandmark.has(kind) || name.length < 2 || name.length > 40 || !/[a-zа-яөүё]{2}/i.test(name) || anyShop.test(name)) return null;
  const noun = nounByKind[kind];
  const full = !noun || (kind !== "bus_stop" && ownNoun.test(name)) || name.toLowerCase().includes(noun) ? name : `${name} ${noun}`;
  const label = full[0].toUpperCase() + full.slice(1);
  // How many metres a landmark may be beaten by a less recognisable one.
  const handicap = wellKnown.has(kind) ? 0 : familiar.has(kind) ? 40 : everydayShop.has(kind) ? 150 : 200;
  return { label, handicap };
}

// ---------------------------------------------------------------- geometry

const lat0 = 47.9;
const lon0 = 106.9;
const shrink = Math.cos(lat0 * Math.PI / 180);
const toMetres = ({ lat, lon }) => [(lon - lon0) * shrink * metresPerDegree, (lat - lat0) * metresPerDegree];

function shapeOf(element) {
  if (element.geometry) return element.geometry.map(toMetres);
  if (element.members) {
    const outlines = element.members.filter((member) => member.geometry && member.role !== "inner").map((member) => member.geometry.map(toMetres));
    return outlines.sort((a, b) => b.length - a.length)[0] ?? null;
  }
  const point = element.center ?? element;
  return point.lat === undefined ? null : [toMetres(point)];
}

function distanceToSegment([x, y], [ax, ay], [bx, by]) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = length ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length)) : 0;
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
}

function simplify(points, tolerance) {
  if (points.length < 3) return points;
  let worst = 0;
  let at = 0;
  const end = points.length - 1;
  for (let index = 1; index < end; index += 1) {
    const distance = distanceToSegment(points[index], points[0], points[end]);
    if (distance > worst) [worst, at] = [distance, index];
  }
  if (worst <= tolerance) return [points[0], points[end]];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

// Works on loose border pieces as well, as long as together they are closed.
function isInside([x, y], lines) {
  let inside = false;
  for (const line of lines) {
    for (let index = 1; index < line.length; index += 1) {
      const [ax, ay] = line[index - 1];
      const [bx, by] = line[index];
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
  }
  return inside;
}

const isArea = (shape) => shape.length > 3 && shape[0][0] === shape.at(-1)[0] && shape[0][1] === shape.at(-1)[1];
const middle = (shape) => [0, 1].map((axis) => shape.reduce((sum, point) => sum + point[axis], 0) / shape.length);
const box = (shape) => [0, 1].map((axis) => [Math.min(...shape.map((point) => point[axis])), Math.max(...shape.map((point) => point[axis]))]);

// ------------------------------------------------------------------- build

const roads = await load("roads");
const buildings = await load("buildings");
const pois = await load("pois");
const areas = await load("areas");
const khoroos = (await loadKhoroos()).flatMap(({ district, khoroo_number: number, geometry }) => (
  geometry.coordinates.map(([border]) => ({ district, number, shape: simplify(border.map(([lon, lat]) => toMetres({ lat, lon })), 4) }))
));

const roadStreets = roads.map((road) => streetName(road.tags["name:mn"] ?? road.tags.name));
const addressStreets = buildings.map((building) => building.tags["addr:street"] && streetName(building.tags["addr:street"]));
const spelling = createStreetList([...roadStreets, ...addressStreets].filter(Boolean));

const estates = areas
  .filter((area) => area.tags.landuse === "residential" || area.tags.place === "residential")
  .map((area) => ({ name: clean(area.tags.name), shape: shapeOf(area) }))
  .filter(({ name, shape }) => shape && isArea(shape) && /хотхон|хороолол|таун|town|garden|гарден|villa|вилла|residence|city|сити|vista|виста|төгөл|хүннү 2222/i.test(name) && name.length <= 30)
  .map((estate) => ({ ...estate, size: box(estate.shape).reduce((product, [from, to]) => product * (to - from), 1) }))
  .sort((a, b) => a.size - b.size);

const found = { roads: [], buildings: [], places: [] };

roads.forEach((road, index) => {
  if (roadStreets[index]) found.roads.push({ street: spelling(roadStreets[index]), shape: simplify(shapeOf(road), 3) });
});

const addLandmark = (tags, shape, handicapExtra = 0) => {
  const landmark = landmarkName(tags);
  if (landmark) found.places.push({ name: landmark.label, handicap: landmark.handicap + handicapExtra, shape });
};

buildings.forEach((building, index) => {
  const { tags } = building;
  const outline = shapeOf(building);
  if (!outline) return;
  const shape = simplify(outline, 1.5);
  const street = addressStreets[index] ? spelling(addressStreets[index]) : null;
  const kind = tags.building ?? "";
  const plot = houseKinds.has(kind) || ((!kind || kind === "yes") && /\d гудамж$/.test(street ?? ""));
  const isLandmark = tags.amenity || tags.healthcare || tags.tourism || /^(school|kindergarten|hospital|university|hotel)$/.test(kind);
  const label = buildingName(tags["addr:housenumber"] ?? "", { plot, home: homeKinds.has(kind) })
    ?? (isLandmark ? null : buildingName(tags.name ?? tags["addr:housename"] ?? "", { plot, home: homeKinds.has(kind) }));
  const centre = middle(outline);

  if (label) {
    const estate = clean(tags["addr:place"]) || estates.find((area) => isInside(centre, [area.shape]))?.name || "";
    const known = !estate || estate.length > 30 || label.toLowerCase().includes(estate.toLowerCase().split(" ")[0]);
    found.buildings.push({ name: known ? label : `${estate}, ${label}`, street, shape });
  }
  // A building known by its name ("Сансар төв") is a landmark even when it has a number.
  if (tags.name && !/\d/.test(tags.name) && !houseKinds.has(kind) && !/yurt|гэр\b|^ger|граж|хүлэмж|сууц|байшин/i.test(tags.name)) {
    addLandmark(isLandmark ? { ...tags, amenity: tags.amenity ?? kind } : { name: tags.name, "name:mn": tags["name:mn"] }, shape, isLandmark ? 0 : -60);
  }
});

const outlines = new Map(areas.map((area) => [`${area.type}${area.id}`, shapeOf(area)]));
for (const poi of pois) {
  const shape = outlines.get(`${poi.type}${poi.id}`) ?? shapeOf(poi);
  if (shape) addLandmark(poi.tags, simplify(shape, 5));
}

for (const { name, shape } of estates) found.places.push({ name, handicap: 30, shape: simplify(shape, 5) });

// A landmark with a better known one close enough beside it is never chosen,
// whichever side it is looked at from, so it need not be published.
const grid = new Map();
const reachM = 200;
const gridKey = (x, y) => `${Math.floor(x / reachM)},${Math.floor(y / reachM)}`;
found.places.forEach((place, index) => {
  for (const [x, y] of place.shape) {
    const key = gridKey(x, y);
    (grid.get(key) ?? grid.set(key, []).get(key)).push({ x, y, index, handicap: place.handicap });
  }
});
const isNeverChosen = ({ handicap, shape: [[x, y], ...rest] }, index) => !rest.length && [-reachM, 0, reachM].some((dx) => [-reachM, 0, reachM].some((dy) => (
  (grid.get(gridKey(x + dx, y + dy)) ?? []).some((other) => {
    const reach = other.handicap + Math.hypot(other.x - x, other.y - y);
    return other.index !== index && (reach < handicap || (reach === handicap && other.index < index));
  })
)));
found.places = found.places.filter((place, index) => !isNeverChosen(place, index));

// One file per cell. Everything near the edge is in both neighbours, so a
// single file always holds the whole surroundings of a point.
rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
const [south, west, north, east] = city.split(",").map(Number);
const flat = (shape, [x, y]) => shape.flatMap((point) => [Math.round(point[0] - x), Math.round(point[1] - y)]);
let files = 0;
let bytes = 0;

for (let row = Math.floor(south / cellLat); row * cellLat < north; row += 1) {
  for (let column = Math.floor(west / cellLon); column * cellLon < east; column += 1) {
    const origin = toMetres({ lat: row * cellLat, lon: column * cellLon });
    const corner = toMetres({ lat: (row + 1) * cellLat, lon: (column + 1) * cellLon });
    const near = (shape) => box(shape).every(([from, to], axis) => to >= origin[axis] - marginM && from <= corner[axis] + marginM);
    const streets = [];
    const streetIndex = (name) => {
      if (!name) return -1;
      if (!streets.includes(name)) streets.push(name);
      return streets.indexOf(name);
    };
    const cell = {
      buildings: found.buildings.filter(({ shape }) => near(shape))
        .map(({ name, street, shape }) => [name, streetIndex(street), flat(shape, origin)]),
      places: found.places.filter(({ shape }) => near(shape))
        .map(({ name, handicap, shape }) => [name, handicap, flat(shape, origin)]),
      // Long roads are cut to the part that matters here.
      roads: found.roads.flatMap(({ street, shape }) => {
        const parts = [];
        for (let index = 1; index < shape.length; index += 1) {
          if (!near([shape[index - 1], shape[index]])) continue;
          if (parts.at(-1)?.at(-1) === shape[index - 1]) parts.at(-1).push(shape[index]);
          else parts.push([shape[index - 1], shape[index]]);
        }
        return parts.map((part) => [streetIndex(street), flat(part, origin)]);
      }),
    };
    if (!cell.buildings.length && !cell.places.length && !cell.roads.length) continue;
    cell.estates = estates.filter(({ shape }) => near(shape)).map(({ name, shape }) => [name, flat(simplify(shape, 5), origin)]);
    cell.khoroos = khoroos.filter(({ shape }) => near(shape)).map(({ district, number, shape }) => [district, number, flat(shape, origin)]);
    const text = JSON.stringify({ streets, ...cell });
    writeFileSync(path.join(output, `${row}-${column}.json`), text);
    files += 1;
    bytes += Buffer.byteLength(text);
  }
}

console.log(`${found.buildings.length} buildings, ${found.places.length} landmarks, ${found.roads.length} road pieces`);
console.log(`${files} files, ${Math.round(bytes / 1024)} KB`);
