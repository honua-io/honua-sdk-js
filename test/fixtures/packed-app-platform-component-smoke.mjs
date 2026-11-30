import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { JSDOM } = await import(pathToFileURL(process.env.HONUA_PACKED_JSDOM_ENTRY).href);
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://packed-consumer.example.test/",
});
for (const name of [
  "window",
  "document",
  "customElements",
  "HTMLElement",
  "Element",
  "Node",
  "NodeFilter",
  "ShadowRoot",
  "DocumentFragment",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "AbortController",
  "AbortSignal",
  "navigator",
  "getComputedStyle",
]) {
  if (name in dom.window) {
    Object.defineProperty(globalThis, name, {
      configurable: true,
      value: dom.window[name],
      writable: true,
    });
  }
}

const webComponents = await import("@honua/app-platform/web-components");
const {
  HonuaMeasurementElement,
  HonuaFeatureEditorElement,
  HonuaFeatureTableElement,
  HonuaPrintExportElement,
  createHonuaApplicationContext,
  createHonuaFeatureTable,
  mountHonuaApplication,
  runHonuaExport,
} = webComponents;
assert.equal(typeof HonuaFeatureEditorElement, "function");
assert.equal(typeof HonuaFeatureTableElement, "function");
assert.equal(typeof HonuaPrintExportElement, "function");
assert.equal(typeof createHonuaApplicationContext, "function");
assert.equal(typeof createHonuaFeatureTable, "function");
assert.equal(typeof mountHonuaApplication, "function");
assert.equal(typeof runHonuaExport, "function");
assert.equal(customElements.get("honua-feature-editor"), HonuaFeatureEditorElement);
assert.equal(customElements.get("honua-feature-table"), HonuaFeatureTableElement);
assert.equal(customElements.get("honua-print-export"), HonuaPrintExportElement);

const applicationHost = document.createElement("main");
document.body.append(applicationHost);
const applicationContext = createHonuaApplicationContext({ status: "ready" });
const mountedApplication = await mountHonuaApplication({
  host: applicationHost,
  context: applicationContext,
});
assert.equal(mountedApplication.context, applicationContext);
assert.equal(mountedApplication.disposed, false);
assert.equal(applicationHost.getAttribute("data-honua-status"), "ready");
mountedApplication.dispose();
assert.equal(mountedApplication.disposed, true);
applicationContext.dispose();
applicationHost.remove();

const editor = document.createElement("honua-feature-editor");
document.body.append(editor);
assert.match(editor.shadowRoot?.textContent ?? "", /No edit workflow is attached/);
editor.remove();

const logicalRowCount = 50_000;
const pageSize = 25;
const tableQueries = [];
const tableEngine = createHonuaFeatureTable({
  sourceId: "packed-records",
  source: {
    descriptor: {
      id: "packed-records",
      protocol: "ogc-features",
      locator: { url: "https://packed-consumer.example.test/ogc/features", collectionId: "records" },
      capabilities: new Set(["query"]),
      schema: { primaryKey: "id" },
    },
    async query(request = {}) {
      tableQueries.push(request);
      const offset = request.pagination?.offset ?? 0;
      const limit = request.pagination?.limit ?? pageSize;
      const features = Array.from({ length: Math.min(limit, logicalRowCount - offset) }, (_unused, index) => ({
        attributes: { id: offset + index + 1, name: `Packed record ${offset + index + 1}` },
      }));
      return {
        features,
        totalCount: logicalRowCount,
        exceededTransferLimit: offset + features.length < logicalRowCount,
      };
    },
  },
  columns: [
    { field: "id", label: "ID", type: "integer" },
    { field: "name", label: "Name", type: "string" },
  ],
  budgets: { pageSize, maxCachedRows: 50, maxRequests: 4, windowOverscan: 0 },
  planner: () => ({
    id: "packed-table-plan",
    fingerprint: "sha256:packed-table-plan",
    pushdown: "full",
    fidelity: "exact",
    estimates: { rows: logicalRowCount },
    steps: [
      {
        id: "packed-remote-page",
        engine: "remote",
        operation: "query",
        pushdown: "full",
        fidelity: "exact",
        reason: "OGC Features filter, sort, and page are server-executed",
      },
    ],
  }),
});
const table = document.createElement("honua-feature-table");
table.table = tableEngine;
document.body.append(table);
await tableEngine.refresh();
assert.equal(tableQueries.length, 1);
assert.equal(table.shadowRoot?.querySelector("[role='grid']")?.getAttribute("aria-rowcount"), "50001");
assert.equal(table.shadowRoot?.querySelectorAll("tbody tr[data-row-key]").length, pageSize);
assert.equal(table.shadowRoot?.querySelector("[data-work-tier='server']")?.textContent, "Server · 1");
assert.match(table.shadowRoot?.querySelector("[data-work-tier='client']")?.textContent ?? "", /^Client · /);

await tableEngine.setScroll({ scrollTop: 40_000 * 32, rowHeight: 32, viewportHeight: 10 * 32 });
assert.equal(tableQueries.length, 2);
assert.equal(table.shadowRoot?.querySelectorAll("tbody tr[data-row-key]").length, 10);
assert.ok(tableEngine.snapshot.count.loaded <= 50);
tableEngine.select(tableEngine.keysForTargets([{ sourceId: "packed-records", id: 49_999 }]));
assert.deepEqual(tableEngine.selectionTargets(), [{ sourceId: "packed-records", id: 49_999 }]);
table.remove();
tableEngine.dispose();

const print = document.createElement("honua-print-export");
document.body.append(print);
const unsupported = await print.requestExport("snapshot");
assert.equal(unsupported.status, "unsupported");
assert.equal(unsupported.bytes, undefined);
assert.equal(unsupported.text, undefined);
assert.equal(unsupported.error?.sdkCode, "core.capability-not-supported");
assert.match(print.shadowRoot?.textContent ?? "", /explicit export adapter/);

const secret = "Bearer packed-consumer-secret";
let adapterState;
const secured = await runHonuaExport({
  kind: "state",
  state: {
    packageId: "packed-consumer",
    status: "ready",
    layers: [{ id: "safe-layer", title: "Safe layer", visible: true, metadata: { authorization: secret } }],
    legend: [],
    viewport: { center: [0, 0], zoom: 1 },
    featuresBySource: {},
    featureStates: [],
    filters: {},
  },
  adapter: {
    id: "packed-security-probe",
    describeCapabilities: () => ({ adapterId: "packed-security-probe", kinds: ["state"], cancellable: false }),
    exportState: (context) => {
      adapterState = context.state;
      return { mediaType: "application/json", text: JSON.stringify(context.state) };
    },
  },
});
assert.equal(secured.status, "ready");
assert.ok((secured.redactions?.length ?? 0) > 0);
assert.doesNotMatch(JSON.stringify(adapterState), /packed-consumer-secret/);
assert.doesNotMatch(secured.text ?? "", /packed-consumer-secret/);

// <honua-measurement> from the installed bytes (issue #1419): the package
// advertises a Custom Elements Manifest, the manifest's claims hold for the
// packed element, and the element measures and tears down correctly.
const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.resolve("@honua/app-platform/web-components"))),
  "..",
);
const packageJson = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
assert.equal(packageJson.customElements, "./custom-elements.json");
const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, packageJson.customElements), "utf8"));
assert.equal(manifest.schemaVersion, "1.0.0");
const measurementModule = manifest.modules.find((module) =>
  module.declarations.some((declaration) => declaration.tagName === "honua-measurement"),
);
assert.ok(measurementModule, "the packed manifest declares honua-measurement");
assert.ok(fs.existsSync(path.join(packageRoot, measurementModule.path)), `${measurementModule.path} ships`);
const measurementDeclaration = measurementModule.declarations.find(
  (declaration) => declaration.tagName === "honua-measurement",
);
assert.equal(customElements.get("honua-measurement"), HonuaMeasurementElement);
assert.deepEqual(
  [...HonuaMeasurementElement.observedAttributes].sort(),
  measurementDeclaration.attributes.map((attribute) => attribute.name).sort(),
);

const measureListeners = new Map();
const measureMap = {
  on(type, listener) {
    measureListeners.set(type, [...(measureListeners.get(type) ?? []), listener]);
  },
  off(type, listener) {
    measureListeners.set(
      type,
      (measureListeners.get(type) ?? []).filter((candidate) => candidate !== listener),
    );
  },
};
const measurement = document.createElement("honua-measurement");
measurement.setAttribute("fidelity", "planar");
measurement.setAttribute("planar-crs", "EPSG:3857");
measurement.setAttribute("unit", "miles");
measurement.setAttribute("precision", "3");
document.body.append(measurement);
measurement.map = measureMap;
measurement.setMode("distance");
for (const lng of [179, -179]) {
  for (const listener of measureListeners.get("click") ?? []) listener({ lngLat: { lng, lat: 0 } });
}
// EPSG:3857 x = R·λ; the antimeridian crossing is the short 2° way.
const expectedMeters = (6_378_137 * 2 * Math.PI) / 180;
assert.ok(Math.abs(measurement.result.distance - expectedMeters) < 1e-6);
assert.equal(measurement.result.crs, "EPSG:3857");
assert.equal(
  measurement.shadowRoot?.querySelector("[role='status']")?.textContent,
  `Distance: ${(expectedMeters / 1609.344).toFixed(3)} mi`,
);
measurement.remove();
for (const type of ["click", "dblclick", "remove"]) {
  assert.equal(measureListeners.get(type)?.length ?? 0, 0, `${type} listener released`);
}

// <honua-coordinate-conversion> and its React binding from the installed bytes
// (issue #1418), against the IOGP Guidance Note 7-2 Pseudo-Mercator example.
const { HonuaCoordinateConversionElement } = webComponents;
assert.equal(customElements.get("honua-coordinate-conversion"), HonuaCoordinateConversionElement);
const conversion = document.createElement("honua-coordinate-conversion");
conversion.setAttribute("source-crs", "EPSG:4326");
conversion.setAttribute("target-crs", "EPSG:3857");
conversion.setAttribute("precision", "2");
document.body.append(conversion);
assert.equal(conversion.convertText(`24°22'54.433"N, 100°20'00.000"W`).text, "-11169055.58, 2800000.00");
assert.equal(conversion.shadowRoot?.querySelector("[data-output]")?.textContent, "-11169055.58, 2800000.00");
assert.equal(conversion.convertText("90, 0").code, "out-of-range");
conversion.remove();

const [{ createElement }, { renderToString }, honuaReact] = await Promise.all([
  import("react"),
  import("react-dom/server"),
  import("@honua/react"),
]);
const reactMarkup = renderToString(
  createElement(honuaReact.HonuaCoordinateConversion, { sourceCrs: "EPSG:4326", targetCrs: "EPSG:3857", precision: 2 }),
);
assert.match(reactMarkup, /^<honua-coordinate-conversion source-crs="EPSG:4326" target-crs="EPSG:3857" precision="2">/);
function ConvertedText() {
  const result = honuaReact.useCoordinateConversion({
    sourceCrs: "EPSG:3857",
    targetCrs: "EPSG:4326",
    precision: 3,
    format: "dms",
    input: "-11169055.576258447, 2800000.003136157",
  });
  return createElement("output", null, result.status === "converted" ? result.text : result.message);
}
assert.equal(renderToString(createElement(ConvertedText)), `<output>24°22&#x27;54.433&quot;N, 100°20&#x27;00.000&quot;W</output>`);

console.log(
  "packedAppPlatformComponents=ok packedMeasurement=manifest+antimeridian+teardown packedCoordinateConversion=reference+react productionFeatureEditor=mounted boundedFeatureTable=50000rows exportCapabilityFailure=closed securityRedaction=proved",
);
