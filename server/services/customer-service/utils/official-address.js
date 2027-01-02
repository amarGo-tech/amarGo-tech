// The numbers of the buildings at a position, from the state land agency: its
// open building map gives the outlines around, its address register the number
// of each. Only positions are sent, never who asks. Both are public services
// that promise nothing, so any trouble just means that no number is known.
const outlinesUrl = "https://nsdi.gov.mn/api/open-layer/10/329/3237/wfs/";
const registerUrl = "https://address.gazar.gov.mn/backend/geominfo";
const metresPerDegree = 111_195;
// A garage or a kiosk, in square metres, is not where anybody lives.
const smallest = 60;
const numbers = new Map();

// The edges [fromX, fromY, toX, toY] of a building, in metres from the position.
function edgesOf(geometry, { latitude, longitude }) {
  const polygons = { Polygon: [geometry?.coordinates], MultiPolygon: geometry?.coordinates }[geometry?.type] ?? [];
  const shrink = Math.cos(latitude * Math.PI / 180);
  return polygons.flat().flatMap((ring) => {
    const points = ring.map(([lng, lat]) => [(lng - longitude) * metresPerDegree * shrink, (lat - latitude) * metresPerDegree]);
    return points.slice(1).map((point, index) => [...points[index], ...point]);
  });
}

// Where a line from west to east at this height goes in and out of the building.
const crossings = (edges, y) => edges
  .filter(([, ay, , by]) => ay > y !== by > y)
  .map(([ax, ay, bx, by]) => ax + ((y - ay) * (bx - ax)) / (by - ay))
  .sort((a, b) => a - b);

const areaOf = (edges) => Math.abs(edges.reduce((sum, [ax, ay, bx, by]) => sum + ax * by - bx * ay, 0) / 2);

function metresAway(edges) {
  if (crossings(edges, 0).filter((x) => x > 0).length % 2) return 0;
  return Math.min(...edges.map(([ax, ay, bx, by]) => {
    const [dx, dy] = [bx - ax, by - ay];
    const along = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(ax + along * dx, ay + along * dy);
  }));
}

// The middle of an L or a U lies outside it, so this takes the widest stretch.
function insideOf(edges) {
  const heights = edges.map(([, y]) => y);
  const [low, high] = [Math.min(...heights), Math.max(...heights)];
  let best = { width: 0, x: 0, y: 0 };
  for (const part of [0.5, 0.25, 0.75]) {
    const y = low + (high - low) * part;
    const sides = crossings(edges, y);
    for (let index = 1; index < sides.length; index += 2) {
      const width = sides[index] - sides[index - 1];
      if (width > best.width) best = { width, x: sides[index] - width / 2, y };
    }
  }
  return best;
}

// The register has its Cyrillic letters encoded twice: "29А" comes as "29Ð\x90".
export function buildingName(number) {
  const text = String(number ?? "");
  const readable = /[\u0080-\u00ff]/.test(text) ? Buffer.from(text, "latin1").toString("utf8") : text;
  const name = readable.replace(/\s/g, "").toUpperCase();
  if (!/^[А-ЯӨҮЁ]?\d{1,4}[А-ЯӨҮЁ]?([/-]\d{1,3}[А-ЯӨҮЁ]?)?$/.test(name)) return "";
  return /^\d+$/.test(name) ? `${name}-р байр` : `${name.replace("-", "/")} байр`;
}

async function ask(fetchImpl, url, query) {
  const response = await fetchImpl(`${url}?${new URLSearchParams(query)}`, { signal: AbortSignal.timeout(3_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}

// The register fails at some spots; the building then just has no number.
async function numberOf(id, point, fetchImpl) {
  if (numbers.has(id)) return numbers.get(id);
  try {
    const { data } = await ask(fetchImpl, registerUrl, point);
    const plot = data?.find(({ type }) => type === "address");
    const name = buildingName(plot?.buildings?.find((building) => building.is_selected)?.old_address_no);
    if (numbers.size >= 5_000) numbers.clear();
    numbers.set(id, name);
    return name;
  } catch {
    return "";
  }
}

// `nearby` has the closest numbered buildings for the customer to choose from.
// `building` is set only when the position leaves no doubt: trials with real
// outlines gave a neighbour's number in half of the cases at 30 m of error.
export async function buildingsAround({ latitude, longitude, accuracy }, fetchImpl = fetch) {
  // With a rougher position it could be any building of the neighbourhood.
  if (!(accuracy <= 50)) return { building: "", nearby: [] };
  const reach = Math.max(20, Math.min(accuracy * 1.5, 45));
  const north = reach / metresPerDegree;
  const east = north / Math.cos(latitude * Math.PI / 180);
  try {
    const { features } = await ask(fetchImpl, outlinesUrl, {
      service: "WFS", version: "1.1.0", request: "GetFeature", typeName: "gp_bu:gp_layer_building2d_b_view",
      outputFormat: "application/json", srsName: "EPSG:4326", maxFeatures: 200,
      bbox: [longitude - east, latitude - north, longitude + east, latitude + north, "EPSG:4326"].join(),
    });
    const around = features
      .map(({ id, geometry }) => ({ id, edges: edgesOf(geometry, { latitude, longitude }) }))
      .filter(({ edges }) => areaOf(edges) >= smallest)
      .map(({ id, edges }) => ({ id, edges, metres: metresAway(edges) }))
      .filter(({ metres }) => metres <= reach)
      .sort((a, b) => a.metres - b.metres)
      .slice(0, 6);
    const names = await Promise.all(around.map(({ id, edges }) => {
      const { x, y } = insideOf(edges);
      return numberOf(id, { latitude: (latitude + (y / reach) * north).toFixed(6), longitude: (longitude + (x / reach) * east).toFixed(6) }, fetchImpl);
    }));
    const certain = around.length > 0 && (around[1]?.metres ?? Infinity) - around[0].metres >= accuracy;
    return {
      building: certain ? names[0] : "",
      nearby: around.map(({ metres }, index) => ({ building: names[index], metres: Math.round(metres) })).filter(({ building }) => building),
    };
  } catch (error) {
    console.warn("[address-register]", error.message);
    return { building: "", nearby: [] };
  }
}
