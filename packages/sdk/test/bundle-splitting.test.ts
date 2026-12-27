import { relative, resolve } from "node:path";
import { createHonua } from "@honua/sdk";
import { build } from "esbuild";
import type { Feature, Polygon } from "geojson";
import { describe, expect, it, vi } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../..");
const RUNTIME_PEERS = [
  "maplibre-gl",
  "pmtiles",
  "hyparquet",
  "geotiff",
  "flatgeobuf",
  "proj4",
  "react",
  "react-dom",
  "@turf/turf",
  "@deck.gl/aggregation-layers",
  "@deck.gl/geo-layers",
  "@deck.gl/layers",
  "@deck.gl/mapbox",
];

function collectInitialInputs(
  outputs: Record<
    string,
    {
      readonly entryPoint?: string;
      readonly imports: readonly { readonly kind: string; readonly path: string; readonly external?: boolean }[];
      readonly inputs: Record<string, unknown>;
    }
  >,
  entryPath: string,
): Set<string> {
  const entryKey = Object.keys(outputs).find((key) => outputs[key].entryPoint?.replaceAll("\\", "/") === entryPath);
  if (!entryKey) throw new Error(`Missing entry output for ${entryPath}`);
  const initialChunks = new Set<string>();
  const queue = [entryKey];
  while (queue.length > 0) {
    const current = queue.pop();
    if (!current || initialChunks.has(current)) continue;
    initialChunks.add(current);
    for (const imp of outputs[current]?.imports ?? []) {
      if (imp.kind === "import-statement" && !imp.external && imp.path in outputs) queue.push(imp.path);
    }
  }
  const initialInputs = new Set<string>();
  for (const chunk of initialChunks) {
    for (const input of Object.keys(outputs[chunk]?.inputs ?? {})) {
      initialInputs.add(input.replaceAll("\\", "/"));
    }
  }
  return initialInputs;
}

describe("@honua/sdk bundle splitting and tree-shaking", () => {
  it("keeps async-only SDK helpers out of @honua/sdk root initial chunks", async () => {
    const entryAbs = resolve(ROOT, "packages/sdk/src/index.ts");
    const entryRel = relative(ROOT, entryAbs).replaceAll("\\", "/");
    const result = await build({
      bundle: true,
      minify: true,
      splitting: true,
      format: "esm",
      platform: "browser",
      absWorkingDir: ROOT,
      outdir: ".bundle-split-test",
      metafile: true,
      write: false,
      external: RUNTIME_PEERS,
      entryPoints: [entryAbs],
    });
    const initialInputs = collectInitialInputs(result.metafile.outputs, entryRel);
    const asyncOnlyModules = [
      "packages/sdk/src/server-description.ts",
      "packages/sdk/src/protocols-result.ts",
      "packages/sdk/src/feature-json.ts",
      "packages/sdk/src/query/page-bounds.ts",
      "packages/sdk/src/read-request.ts",
      "packages/sdk/src/edit-ids.ts",
      "packages/sdk/src/query/collect.ts",
    ];
    for (const mod of asyncOnlyModules) {
      expect(initialInputs.has(mod), `${mod} should stay in an async chunk`).toBe(false);
    }
    expect(initialInputs.has("packages/sdk/src/request-cancel.ts")).toBe(true);
  });

  it("tree-shakes basemap and preset builders out of narrow cartography imports", async () => {
    const paletteBuild = await build({
      bundle: true,
      minify: true,
      format: "esm",
      platform: "browser",
      write: false,
      stdin: {
        contents: `import { resolvePalette } from "./packages/sdk/src/cartography/index.ts";
console.log(resolvePalette("blues"));`,
        resolveDir: ROOT,
        sourcefile: "palette-only.ts",
      },
    });
    const paletteCode = paletteBuild.outputFiles[0].text;
    expect(paletteCode).not.toContain("honua-paper");
    expect(paletteCode).not.toContain("fill-extrusion-height");

    const skyBuild = await build({
      bundle: true,
      minify: true,
      format: "esm",
      platform: "browser",
      write: false,
      stdin: {
        contents: `import { buildSkySpec } from "./packages/sdk/src/cartography/index.ts";
console.log(buildSkySpec("dark"));`,
        resolveDir: ROOT,
        sourcefile: "sky-only.ts",
      },
    });
    const skyCode = skyBuild.outputFiles[0].text;
    expect(skyCode).toContain("sky-color");
    expect(skyCode).not.toContain("okabe-ito");
  });

  it("executes lazy-loaded memory query, count, extent, edit ID resolution, and dynamic geofences", async () => {
    const honua = createHonua();
    const parcels = await honua.open<{ OBJECTID: number; zone: string }>({
      id: "parcels",
      features: [
        {
          type: "Feature",
          id: 1,
          geometry: { type: "Point", coordinates: [-156.45, 20.88] },
          properties: { OBJECTID: 1, zone: "Ag" },
        },
      ],
    });
    expect(await parcels.count()).toBe(1);
    expect(await parcels.extent()).toEqual([-156.45, 20.88, -156.45, 20.88]);
    const editResult = await parcels.applyEdits({
      updates: [{ type: "Feature", geometry: null, properties: { OBJECTID: 1, zone: "Res" } }],
    });
    expect(editResult.committed).toBe(true);
    expect((await parcels.query()).features[0].properties.zone).toBe("Res");

    const zoneFeature: Feature<Polygon> = {
      type: "Feature",
      id: "harbor",
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [10, 0],
            [10, 10],
            [0, 10],
            [0, 0],
          ],
        ],
      },
      properties: {},
    };
    const zones = await honua.open({ id: "zones", features: [zoneFeature] });
    const fleet = await honua.open({ id: "fleet", features: [] });
    const stream = fleet.stream();
    const events: string[] = [];
    stream.onZoneEnter(zones, ({ data }) => void events.push(`enter:${data.featureId}`));
    stream.push({
      kind: "upsert",
      id: "v1",
      feature: { type: "Feature", id: "v1", geometry: { type: "Point", coordinates: [5, 5] }, properties: {} },
    });
    await vi.waitFor(() => expect(events).toEqual(["enter:v1"]));
    await stream.close();
  });
});
