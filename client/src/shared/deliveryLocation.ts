export type DeliveryLocation = { latitude: number; longitude: number; accuracy?: number };

type Fix = { latitude: number; longitude: number; accuracy: number; live: boolean };

// Hands over the first position at once and better ones after it, until the fix
// is exact or the time is up.
export function watchAccurateLocation({
  geolocation,
  onPosition,
  onComplete,
  onError,
  durationMs = 15_000,
  patienceMs = 60_000,
  now = Date.now,
}: {
  geolocation: Pick<Geolocation, "watchPosition" | "clearWatch" | "getCurrentPosition">;
  onPosition: (position: DeliveryLocation) => void;
  onComplete: (position: DeliveryLocation) => void;
  onError: (error: { code: number; message: string }) => void;
  durationMs?: number;
  patienceMs?: number;
  now?: () => number;
}) {
  let best: Fix | undefined;
  let shown: Fix | undefined;
  let newest: { time: number; at: number } | undefined;
  let closed = false;
  let watchId: number | undefined;
  let watchTimer: ReturnType<typeof setTimeout> | undefined;
  let endTimer: ReturnType<typeof setTimeout> | undefined;
  const failed = new Set<string>();

  function stop() {
    closed = true;
    if (watchId !== undefined) geolocation.clearWatch(watchId);
    clearTimeout(watchTimer);
    clearTimeout(endTimer);
  }
  function endIn(ms: number) {
    clearTimeout(endTimer);
    endTimer = setTimeout(finish, ms);
  }
  function show(fix: Fix) {
    shown = fix;
    onPosition({ latitude: fix.latitude, longitude: fix.longitude, accuracy: fix.accuracy });
  }
  function finish() {
    if (closed) return;
    stop();
    if (!best) {
      onError({ code: 3, message: "Шинэ GPS хэмжилт авч чадсангүй." });
      return;
    }
    if (best !== shown) show(best);
    onComplete({ latitude: best.latitude, longitude: best.longitude, accuracy: best.accuracy });
  }

  // A phone may first hand out the place it remembers. Its clock can also be
  // minutes off the satellites', so an old time alone proves nothing: readings
  // whose times advance with the clock are being measured now.
  function isLive(time: number) {
    const at = now();
    const before = newest;
    if (!before || time > before.time) newest = { time, at };
    return at - time <= 10_000
      || Boolean(before && time > before.time && Math.abs(at - before.at - (time - before.time)) < 3000);
  }

  function accept(position: GeolocationPosition) {
    if (closed) return;
    const { latitude, longitude, accuracy } = position.coords;
    if (!validCoordinates({ latitude, longitude }) || !Number.isFinite(accuracy) || accuracy <= 0
      || !Number.isFinite(position.timestamp)) return;
    const live = isLive(position.timestamp);
    if (!live && now() - position.timestamp > 120_000) return;
    if (best && (live === best.live ? accuracy >= best.accuracy : best.live)) return;
    if (!best) endIn(durationMs);
    best = { latitude, longitude, accuracy, live };
    if (live && accuracy <= 30) finish();
    else if (!shown || shown.live !== live || accuracy <= shown.accuracy / 2) show(best);
  }

  function fail(source: string, error: { code: number; message: string }) {
    if (closed) return;
    if (error.code === 1) {
      stop();
      onError(error);
      return;
    }
    // A fix can still follow a timeout, but rarely once both requests gave up.
    failed.add(source);
    if (failed.size === 2 && !best) endIn(Math.min(4000, durationMs));
  }

  function watch() {
    if (closed || watchId !== undefined) return;
    clearTimeout(watchTimer);
    watchId = geolocation.watchPosition(accept, (error) => fail("watch", error), {
      enableHighAccuracy: true, maximumAge: 0, timeout: durationMs,
    });
    if (closed) geolocation.clearWatch(watchId);
  }

  // The limits inside the requests start after the permission question; this one
  // only ends a question that nobody answers.
  endIn(patienceMs);
  try {
    // Wi-Fi and cell towers answer within a second or two, also indoors where
    // satellites do not. Asked first, because next to a precise request some
    // phones use satellites for both.
    geolocation.getCurrentPosition((position) => {
      accept(position);
      watch();
    }, (error) => {
      fail("quick", error);
      watch();
    }, { enableHighAccuracy: false, maximumAge: 60_000, timeout: 5000 });
    if (!closed && watchId === undefined) watchTimer = setTimeout(watch, 2500);
  } catch {
    stop();
    onError({ code: 2, message: "Байршил авах боломжгүй байна." });
  }
  return stop;
}

// What the customer can do when the phone gives no position.
export function locationHelp(code: number, userAgent: string) {
  if (/FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly/i.test(userAgent)) {
    return "Энэ апп дотор байршил авч чадсангүй. Линкээ Chrome эсвэл Safari дээр нээгээд дахин дарна уу.";
  }
  if (code !== 1) return "Байршил авч чадсангүй. Утасныхаа байршлыг (Location/GPS) асаагаад дахин дарна уу.";
  if (/iPhone|iPad/.test(userAgent)) {
    return "Байршлын зөвшөөрөл хаалттай байна. Settings → Privacy & Security → Location Services → Safari Websites-ийг “While Using” болгоод дахин дарна уу.";
  }
  return "Байршлын зөвшөөрөл хаалттай байна. Дээр сайтын хаягийн зүүн талын тэмдэг дээр дараад Location (Байршил)-ийг зөвшөөрөөд дахин дарна уу.";
}

export function validCoordinates(location: DeliveryLocation) {
  return Number.isFinite(location.latitude) && Math.abs(location.latitude) <= 90
    && Number.isFinite(location.longitude) && Math.abs(location.longitude) <= 180;
}

export function preciseLocation(location: DeliveryLocation) {
  return validCoordinates(location) && Number.isFinite(location.accuracy)
    && Number(location.accuracy) > 0 && Number(location.accuracy) <= 100;
}

export type AddressPlace = {
  place_id?: number;
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string | undefined>;
};

export function reverseAddressText(place: AddressPlace) {
  const displayName = place.display_name?.trim();
  if (displayName) return displayName;
  const address = place.address ?? {};
  const parts = [
    [address.road ?? address.pedestrian ?? address.footway, address.house_number].filter(Boolean).join(" "),
    address.neighbourhood ?? address.suburb,
    address.city_district ?? address.district,
    address.city ?? address.town ?? address.village,
    address.state,
    address.country,
  ].map((part) => part?.trim()).filter((part): part is string => Boolean(part));
  return [...new Set(parts)].join(", ");
}

export function addressSuggestion(place: AddressPlace, location: DeliveryLocation) {
  const point = { latitude: Number(place.lat), longitude: Number(place.lon) };
  if (!validCoordinates(point)) return null;
  const radians = Math.PI / 180;
  const deltaLat = (point.latitude - location.latitude) * radians;
  const deltaLng = (point.longitude - location.longitude) * radians;
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(location.latitude * radians)
    * Math.cos(point.latitude * radians) * Math.sin(deltaLng / 2) ** 2;
  const meters = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const address = place.address ?? {};
  // The street is only trusted when both the fix and the match are close.
  const nearby = meters <= 150 && (location.accuracy === undefined || location.accuracy <= 100);
  const street = nearby ? address.road ?? address.pedestrian ?? address.footway : undefined;
  // OSM's one-word suburb labels (e.g. "Цайз") cover far more than the place they
  // name, so only khoroo and khoroolol names are kept.
  const khoroo = [address.neighbourhood, address.suburb, address.residential].find((name) => name?.includes("хороо"));
  const district = address.city_district ?? address.district;
  if (!street && !khoroo && !district) return null;
  const label = [
    street && [street, address.house_number].filter(Boolean).join(" "),
    khoroo,
    district,
    address.city ?? address.town ?? address.state,
  ].filter(Boolean).join(", ");
  if (!label) return null;
  return { id: String(place.place_id ?? "gps"), label, detail: label };
}

export async function fetchDeliveryAddress(
  point: DeliveryLocation,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
) {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(point.latitude));
  url.searchParams.set("lon", String(point.longitude));
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("zoom", "18");
  url.searchParams.set("accept-language", "mn,en");
  const response = await fetchImpl(url, { signal });
  if (!response.ok) throw new Error("Хаяг татахад алдаа гарлаа.");
  return addressSuggestion(await response.json(), point);
}

type NearbyElement = {
  tags?: Record<string, string | undefined>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: Array<{ lat: number; lon: number }>;
};

function metersBetween(location: DeliveryLocation, lat: number, lon: number) {
  const x = (lon - location.longitude) * Math.cos(location.latitude * Math.PI / 180);
  return Math.hypot(x, lat - location.latitude) * 111_320;
}

// How far (m) a landmark of this kind may be beaten by a less recognisable one.
function landmarkPenalty(tags: Record<string, string | undefined>) {
  if (/^(school|kindergarten|university|college|hospital|marketplace)$/.test(tags.amenity ?? "")) return 0;
  if (tags.highway === "bus_stop" || /^(bank|fuel|clinic)$/.test(tags.amenity ?? "")) return 40;
  if (tags.shop === "mall" || tags.shop === "supermarket") return 80;
  return 120;
}

const genericName = /^(хүнсний дэлгүүр|хүнсний мухлаг|эмийн сан|мини маркет|mini market|дэлгүүр)$/i;

// Street, building number and the best known landmark around a GPS fix.
export function nearbyDetails(elements: NearbyElement[], location: DeliveryLocation) {
  let street: { name: string; meters: number } | undefined;
  let house: { name: string; meters: number } | undefined;
  let landmark: { name: string; score: number } | undefined;
  for (const element of elements) {
    const tags = element.tags ?? {};
    if (element.geometry) {
      const meters = Math.min(...element.geometry.map((node) => metersBetween(location, node.lat, node.lon)));
      if (tags.name && meters <= 120 && (!street || meters < street.meters)) street = { name: tags.name, meters };
      continue;
    }
    const lat = element.lat ?? element.center?.lat;
    const lon = element.lon ?? element.center?.lon;
    if (lat === undefined || lon === undefined) continue;
    const meters = metersBetween(location, lat, lon);
    const number = tags["addr:housenumber"];
    if (number && meters <= 60 && (!house || meters < house.meters)) {
      house = { name: /байр|тоот/i.test(number) ? number : `${number}-р байр`, meters };
    }
    const name = tags.name?.trim();
    if (!name || genericName.test(name) || tags.landuse) continue;
    const score = meters + landmarkPenalty(tags);
    if (!landmark || score < landmark.score) landmark = { name, score };
  }
  return { street: street?.name, house: house?.name, landmark: landmark?.name };
}

async function fetchNearbyElements(point: DeliveryLocation, signal: AbortSignal, fetchImpl: typeof fetch) {
  const around = (meters: number) => `(around:${meters},${point.latitude},${point.longitude})`;
  const query = `[out:json][timeout:8];way${around(120)}[highway][name];out tags geom;(`
    + `nwr${around(300)}[name][amenity~"^(school|kindergarten|university|college|hospital|clinic|bank|pharmacy|fuel|marketplace)$"];`
    + `nwr${around(250)}[name][shop];nwr${around(250)}[highway=bus_stop][name];nwr${around(60)}["addr:housenumber"];`
    + `);out tags center 120;`;
  const response = await fetchImpl("https://overpass-api.de/api/interpreter", {
    method: "POST", body: new URLSearchParams({ data: query }), signal,
  });
  if (!response.ok) throw new Error("Ойр орчмын мэдээлэл татаж чадсангүй.");
  return ((await response.json()) as { elements?: NearbyElement[] }).elements ?? [];
}

// The most complete address text we can offer: district from the geocoder, plus
// whatever is mapped around the point. Either service may fail on its own.
export async function fetchDetailedAddress(point: DeliveryLocation, signal: AbortSignal, fetchImpl: typeof fetch = fetch) {
  const precise = point.accuracy === undefined || point.accuracy <= 100;
  const [base, around] = await Promise.allSettled([
    fetchDeliveryAddress(point, signal, fetchImpl),
    precise ? fetchNearbyElements(point, signal, fetchImpl) : Promise.resolve([]),
  ]);
  const area = base.status === "fulfilled" ? base.value?.label ?? "" : "";
  const near = nearbyDetails(around.status === "fulfilled" ? around.value : [], point);
  const street = near.street && !area.includes(near.street) ? near.street : undefined;
  const landmark = near.landmark ? `${near.landmark} орчим` : undefined;
  return [near.house, street, landmark, area].filter(Boolean).join(", ");
}
