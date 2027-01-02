import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { createCameraSession } from "../src/shared/cameraSession.ts";
import { addressSuggestion, locationHelp, preciseLocation, validCoordinates, watchAccurateLocation, fetchDeliveryAddress, reverseAddressText, nearbyDetails, fetchDetailedAddress } from "../src/shared/deliveryLocation.ts";

test("full reverse-geocoded addresses are kept even without a road field", () => {
  assert.equal(reverseAddressText({
    display_name: "12-р хороо, Баянзүрх дүүрэг, Улаанбаатар, Монгол",
    address: { suburb: "12-р хороо", city: "Улаанбаатар" },
  }), "12-р хороо, Баянзүрх дүүрэг, Улаанбаатар, Монгол");
});

test("structured locality fields still produce text when display_name is missing", () => {
  assert.equal(reverseAddressText({ address: {
    suburb: "Тестийн хороо", city_district: "Тестийн дүүрэг", city: "Дархан", country: "Монгол",
  } }), "Тестийн хороо, Тестийн дүүрэг, Дархан, Монгол");
});

test("empty provider data never fabricates a place name", () => {
  assert.equal(reverseAddressText({}), "");
});

test("GPS address lookup uses the measured coordinates and returns a street address", async () => {
  const controller = new AbortController();
  const result = await fetchDeliveryAddress({ latitude: 47.92, longitude: 106.92 }, controller.signal, async (url, options) => {
    assert.equal(url.searchParams.get("lat"), "47.92");
    assert.equal(url.searchParams.get("lon"), "106.92");
    assert.equal(options.signal, controller.signal);
    return new Response(JSON.stringify({ lat: "47.92", lon: "106.92", address: {
      road: "Энхтайваны өргөн чөлөө", house_number: "12", city: "Улаанбаатар",
    } }));
  });
  assert.equal(result.label, "Энхтайваны өргөн чөлөө 12, Улаанбаатар");
});

test("a locality name alone cannot fill the detailed delivery address", () => {
  assert.equal(addressSuggestion({ lat: "47.92", lon: "106.92", address: {
    suburb: "Цайз", city: "Улаанбаатар",
  } }, { latitude: 47.92, longitude: 106.92 }), null);
});

test("address provider errors stay errors instead of inventing an address", async () => {
  await assert.rejects(fetchDeliveryAddress({ latitude: 47.92, longitude: 106.92 }, new AbortController().signal,
    async () => new Response("Unavailable", { status: 503 })));
});

function deviceFix(latitude, accuracy, timestamp = Date.now()) {
  return { timestamp, coords: { latitude, longitude: 106.92, accuracy } };
}

function gpsHarness(extra = {}) {
  const asked = {};
  const cleared = [];
  const updates = [];
  const completed = [];
  const errors = [];
  const stop = watchAccurateLocation({
    geolocation: {
      getCurrentPosition(success, failure, options) { asked.quick = { success, failure, options }; },
      watchPosition(success, failure, options) { asked.watch = { success, failure, options }; return 17; },
      clearWatch(id) { cleared.push(id); },
    },
    onPosition: (value) => updates.push(value),
    onComplete: (value) => completed.push(value),
    onError: (value) => errors.push(value),
    ...extra,
  });
  return { asked, cleared, updates, completed, errors, stop };
}

test("the first position is handed over at once and a precise one replaces it", () => {
  const gps = gpsHarness();
  gps.asked.quick.success(deviceFix(47.9, 900));
  assert.deepEqual(gps.updates, [{ latitude: 47.9, longitude: 106.92, accuracy: 900 }]);
  assert.equal(gps.asked.watch.options.maximumAge, 0);
  assert.equal(gps.asked.watch.options.enableHighAccuracy, true);
  gps.asked.watch.success(deviceFix(47.905, 700));
  assert.equal(gps.updates.length, 1, "a small gain is not worth another address lookup");
  gps.asked.watch.success(deviceFix(47.91, 300));
  assert.equal(gps.updates.length, 2);
  gps.asked.watch.success(deviceFix(47.92, 12));
  assert.equal(gps.updates.at(-1).latitude, 47.92);
  assert.deepEqual(gps.completed, [{ latitude: 47.92, longitude: 106.92, accuracy: 12 }]);
  assert.deepEqual(gps.cleared, [17]);
});

test("a place the phone remembers from long ago and broken readings are never used", () => {
  const gps = gpsHarness();
  gps.asked.quick.success(deviceFix(47.9, 10, Date.now() - 300000));
  gps.asked.watch.success(deviceFix(NaN, 10));
  gps.asked.watch.success(deviceFix(47.9, -1));
  assert.equal(gps.updates.length, 0);
  gps.asked.watch.success(deviceFix(47.92, 60));
  assert.equal(gps.updates[0].latitude, 47.92);
  gps.stop();
});

test("a place from a minute ago gives way to a live reading, even a rougher one", () => {
  const gps = gpsHarness();
  gps.asked.quick.success(deviceFix(47.9, 10, Date.now() - 50000));
  assert.equal(gps.updates[0].latitude, 47.9);
  assert.equal(gps.completed.length, 0);
  gps.asked.watch.success(deviceFix(47.92, 60));
  assert.equal(gps.updates[1].latitude, 47.92);
  gps.stop();
});

test("a phone whose clock is minutes wrong still gives a position", () => {
  let clock = Date.now();
  const fast = gpsHarness({ now: () => clock });
  fast.asked.quick.success(deviceFix(47.92, 12, clock - 200000));
  assert.equal(fast.updates.length, 0);
  clock += 1000;
  fast.asked.watch.success(deviceFix(47.92, 12, clock - 200000));
  assert.equal(fast.completed.length, 1);
  const slow = gpsHarness({ now: () => clock });
  slow.asked.quick.success(deviceFix(47.92, 12, clock + 200000));
  assert.equal(slow.completed.length, 1);
});

test("a worse reading never replaces the best GPS measurement", async () => {
  const gps = gpsHarness({ durationMs: 10 });
  gps.asked.quick.success(deviceFix(47.91, 80));
  gps.asked.watch.success(deviceFix(47.95, 2000));
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(gps.updates.length, 1);
  assert.equal(gps.completed[0].latitude, 47.91);
});

test("cancelled GPS acquisition ignores late device callbacks", () => {
  const gps = gpsHarness();
  gps.stop();
  gps.asked.quick.success(deviceFix(47.92, 10));
  assert.equal(gps.updates.length, 0);
  assert.equal(gps.completed.length, 0);
  assert.equal(gps.asked.watch, undefined);
});

test("permission denied ends at once and reports an explicit error", () => {
  const gps = gpsHarness();
  gps.asked.quick.failure({ code: 1, message: "Denied" });
  assert.deepEqual(gps.errors.map((error) => error.code), [1]);
  assert.equal(gps.asked.watch, undefined);
});

test("the precise request starts by itself when the quick one stays silent", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const gps = gpsHarness();
    mock.timers.tick(2400);
    assert.equal(gps.asked.watch, undefined);
    mock.timers.tick(200);
    assert.ok(gps.asked.watch);
    gps.stop();
  } finally {
    mock.timers.reset();
  }
});

test("reading the permission question does not use up the time for measuring", async () => {
  const gps = gpsHarness({ durationMs: 10 });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(gps.errors.length, 0);
  gps.asked.quick.success(deviceFix(47.92, 20));
  assert.equal(gps.completed.length, 1);
});

test("no device measurement produces an error, never a fallback coordinate", async () => {
  const gps = gpsHarness({ durationMs: 10 });
  gps.asked.quick.failure({ code: 3, message: "Timeout" });
  gps.asked.watch.failure({ code: 2, message: "Unavailable" });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(gps.completed.length, 0);
  assert.equal(gps.errors[0].code, 3);
});

test("the help names the settings of the phone in the customer's hand", () => {
  assert.match(locationHelp(1, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) Safari/604.1"), /Location Services/);
  assert.match(locationHelp(1, "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile"), /сайтын хаягийн/);
  assert.match(locationHelp(2, "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile"), /асаагаад/);
  assert.match(locationHelp(1, "Mozilla/5.0 (Linux; Android 15) Chrome/140.0 Mobile [FB_IAB/FB4A]"), /Chrome эсвэл Safari/);
});

function fakeCamera(getStream) {
  const state = { active: false, error: "" };
  const track = { stopped: false, onended: null, stop() { this.stopped = true; } };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] };
  const session = createCameraSession({
    getStream: getStream ?? (async () => stream),
    onActive: (value) => { state.active = value; },
    onError: (value) => { state.error = value; },
  });
  const video = () => ({ srcObject: null, playCount: 0, async play() { this.playCount++; } });
  return { session, state, stream, track, video };
}

test("camera attaches after the retake video element mounts", async () => {
  const camera = fakeCamera();
  await camera.session.start();
  const video = camera.video();
  camera.session.attach(video);
  assert.equal(video.srcObject, camera.stream);
  assert.equal(video.playCount, 1);
  assert.equal(camera.state.active, true);
  camera.session.stop();
});

test("replacing the video node reattaches the running camera without stopping it", async () => {
  const camera = fakeCamera();
  const oldVideo = camera.video();
  camera.session.attach(oldVideo);
  await camera.session.start();
  camera.session.attach(null);
  const nextVideo = camera.video();
  camera.session.attach(nextVideo);
  assert.equal(oldVideo.srcObject, null);
  assert.equal(nextVideo.srcObject, camera.stream);
  assert.equal(camera.track.stopped, false);
  camera.session.stop();
});

test("closing the wizard while permission is pending releases the late stream", async () => {
  let resolveStream;
  const camera = fakeCamera(() => new Promise((resolve) => { resolveStream = resolve; }));
  const started = camera.session.start();
  camera.session.stop();
  resolveStream(camera.stream);
  await started;
  assert.equal(camera.track.stopped, true);
  assert.equal(camera.state.active, false);
});

test("camera disconnection enables retry and reports the interruption", async () => {
  const camera = fakeCamera();
  await camera.session.start();
  camera.track.onended();
  assert.equal(camera.state.active, false);
  assert.match(camera.state.error, /тасарлаа/);
});

test("playback rejection stops the stream instead of leaving a blank active preview", async () => {
  const camera = fakeCamera();
  camera.session.attach({ srcObject: null, play: async () => { throw new Error("play failed"); } });
  await camera.session.start();
  assert.equal(camera.state.active, false);
  assert.equal(camera.track.stopped, true);
  assert.match(camera.state.error, /тоглосонгүй/);
});

test("coarse or invalid device fixes are not treated as precise GPS", () => {
  assert.equal(preciseLocation({ latitude: 47.92, longitude: 106.92, accuracy: 3000 }), false);
  assert.equal(preciseLocation({ latitude: 47.92, longitude: 106.92 }), false);
  assert.equal(preciseLocation({ latitude: 47.92, longitude: 106.92, accuracy: 15 }), true);
  assert.equal(validCoordinates({ latitude: NaN, longitude: 106.92 }), false);
  assert.equal(validCoordinates({ latitude: 91, longitude: 106.92 }), false);
});

test("a reverse result for a distant similarly named place is discarded", () => {
  assert.equal(addressSuggestion({ lat: "47.95", lon: "106.98", address: { road: "Wrong road" } }, {
    latitude: 47.92, longitude: 106.92,
  }), null);
});

test("nearby address suggestions keep house number and region without inventing a city", () => {
  const suggestion = addressSuggestion({
    lat: "49.47", lon: "105.98", name: "Unrelated shop",
    address: { house_number: "12", road: "Төв зам", city: "Дархан" },
  }, { latitude: 49.47, longitude: 105.98 });
  assert.equal(suggestion.label, "Төв зам 12, Дархан");
  assert.equal(suggestion.label.includes("Unrelated shop"), false);
  assert.equal(suggestion.label.includes("Ulaanbaatar"), false);
});

test("a suburb label is dropped while the khoroo and district still fill the address", () => {
  const address = { suburb: "Цайз", neighbourhood: "26-р хороо", city_district: "Баянзүрх дүүрэг", city: "Улаанбаатар" };
  assert.equal(addressSuggestion({ lat: "47.92", lon: "106.92", address }, { latitude: 47.92, longitude: 106.92 }).label,
    "26-р хороо, Баянзүрх дүүрэг, Улаанбаатар");
});

test("a coarse fix fills the district but not a street", () => {
  const address = { road: "Тестийн гудамж", city_district: "Баянзүрх дүүрэг", city: "Улаанбаатар" };
  assert.equal(addressSuggestion({ lat: "47.92", lon: "106.92", address }, { latitude: 47.92, longitude: 106.92, accuracy: 900 }).label,
    "Баянзүрх дүүрэг, Улаанбаатар");
});

test("the nearest street, building number and best known landmark are picked", () => {
  const here = { latitude: 47.92, longitude: 106.92 };
  assert.deepEqual(nearbyDetails([
    { tags: { highway: "residential", name: "Тестийн гудамж" }, geometry: [{ lat: 47.9201, lon: 106.92 }] },
    { tags: { "addr:housenumber": "12" }, center: { lat: 47.92005, lon: 106.92 } },
    { tags: { shop: "supermarket", name: "Хүнсний дэлгүүр" }, lat: 47.92, lon: 106.92 },
    { tags: { shop: "supermarket", name: "Ойрын маркет" }, lat: 47.9203, lon: 106.92 },
    { tags: { amenity: "school", name: "55-р сургууль" }, lat: 47.9208, lon: 106.92 },
  ], here), { street: "Тестийн гудамж", house: "12-р байр", landmark: "55-р сургууль" });
});

test("the district still fills the address when the nearby lookup fails", async () => {
  const text = await fetchDetailedAddress({ latitude: 47.92, longitude: 106.92, accuracy: 9 }, new AbortController().signal,
    async (url) => String(url).includes("overpass")
      ? new Response("busy", { status: 429 })
      : new Response(JSON.stringify({ lat: "47.92", lon: "106.92", address: { city_district: "Баянзүрх дүүрэг", city: "Улаанбаатар" } })));
  assert.equal(text, "Баянзүрх дүүрэг, Улаанбаатар");
});
