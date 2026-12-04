import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { featureFilter } from "@maplibre/maplibre-gl-style-spec";

const [observationsPath, registrationPath, revision, snapshotPath] = process.argv.slice(2);
assert.ok(["0", "1", "2"].includes(revision), "Specify revision 0, 1 or 2");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const original = read(observationsPath);
const { edits, second } = read(registrationPath);
const expected = new Map(original);
for (const event of [edits, second].slice(0, Number(revision))) {
  for (const [id, note] of event) {
    assert.ok(expected.has(id), "Registration contains an unknown feature");
    expected.set(id, note);
  }
}

function readVisitLayer(map) {
  assert.equal(map.format, "honua_map.v1");
  assert.equal(map.mapId, "field-visit-review");
  assert.deepEqual(map.initialView, { bbox: [-157.01, 20.99, -156.94, 21.08], crs: "EPSG:4326" });
  const style = map.mapSpec;
  assert.equal(style.version, 8);
  const layer = style.layers.find(({ id }) => id === "visits");
  assert.equal(layer.type, "circle");
  assert.equal(layer.layout?.visibility ?? "visible", "visible");
  assert.deepEqual(layer.paint, { "circle-radius": 6, "circle-color": "#2564a8" });
  assert.ok(Array.isArray(layer.filter), "Missing visit filter");
  const source = style.sources[layer.source];
  assert.equal(source.type, "geojson");
  assert.equal(source.data.type, "FeatureCollection");
  return { features: source.data.features, includes: featureFilter(layer.filter).filter };
}

function checkRow(feature, note) {
  const { id, properties, geometry } = feature;
  assert.equal(feature.type, "Feature");
  assert.equal(properties.objectid, id);
  assert.equal(properties.inspection_note, note);
  assert.equal(geometry.type, "Point");
  const coordinates = [-157 + (id % 50) * 0.001, 21 + (id % 70) * 0.001];
  assert.equal(geometry.coordinates.length, 2);
  for (const [index, value] of geometry.coordinates.entries()) {
    assert.ok(Number.isFinite(value) && Math.abs(value - coordinates[index]) <= 1e-9, "Wrong point");
  }
}

try {
  const { features, includes } = readVisitLayer(read(snapshotPath).map);
  const pending = new Map(expected);
  const visits = new Set();
  for (const feature of features) {
    assert.ok(pending.has(feature.id), "Unknown or duplicate feature");
    checkRow(feature, pending.get(feature.id));
    pending.delete(feature.id);
    if (includes({ zoom: 10 }, { type: 1, id: feature.id, properties: feature.properties })) {
      visits.add(feature.id);
    }
  }
  assert.equal(pending.size, 0, "Incomplete source");
  const expectedVisits = new Set([...expected].filter(([, note]) => note === null).map(([id]) => id));
  assert.deepEqual(visits, expectedVisits, "Wrong visit list");
  console.log(JSON.stringify({ pass: true, rows: features.length, visits: visits.size }));
} catch (error) {
  console.log(JSON.stringify({ pass: false, error: error.code ?? error.name }));
  process.exitCode = 1;
}
