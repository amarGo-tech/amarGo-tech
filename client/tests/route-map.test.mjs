import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/InteractiveRouteMap.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const module = { exports: {} };
new Function("require", "module", "exports", compiled)(createRequire(import.meta.url), module, module.exports);
const { InteractiveRouteMap } = module.exports;
const render = (props) => renderToStaticMarkup(React.createElement(InteractiveRouteMap, props));

test("invalid coordinates never render markers or contaminate map projection", () => {
  const html = render({ markers: [
    { id: "bad", point: { lat: 91, lng: 106 }, label: "invalid-marker", kind: "gps" },
    { id: "empty", point: { lat: null, lng: null }, label: "empty-marker", kind: "gps" },
  ] });
  assert.doesNotMatch(html, /invalid-marker|empty-marker|NaN|Infinity/);
});

test("polar coordinates and invalid initial zoom produce finite valid tiles", () => {
  for (const initialZoom of [NaN, Infinity, -2, 99, 12.5]) {
    for (const lat of [-90, 90]) {
      const html = render({ initialZoom, markers: [
        { id: "pole", point: { lat, lng: 180 }, label: "pole", kind: "gps" },
      ] });
      assert.doesNotMatch(html, /NaN|Infinity/);
      const tiles = [...html.matchAll(/tile\.openstreetmap\.org\/(\d+)\/(\d+)\/(\d+)\.png/g)];
      assert.ok(tiles.length > 0);
      for (const [, z, x, y] of tiles) {
        assert.ok(Number(z) >= 10 && Number(z) <= 18);
        assert.ok(Number(x) < 2 ** Number(z));
        assert.ok(Number(y) < 2 ** Number(z));
      }
    }
  }
});
