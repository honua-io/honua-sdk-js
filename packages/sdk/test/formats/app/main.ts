import { createHonua } from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import "maplibre-gl/dist/maplibre-gl.css";

const EMPTY_STYLE = { version: 8, sources: {}, layers: [] };
const honua = createHonua();

type Reader = (address: string) => Promise<unknown>;

/** Mount a file and give its map, with the drawing kept so that its pixels can be read. */
async function mountMap(address: string) {
  const { map } = await honua.mount("#map", {
    source: address,
    style: EMPTY_STYLE,
    center: [-156.5, 21],
    zoom: 6,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  return map as any;
}

const readers: Record<string, Reader> = {
  "places-wkb.parquet": async (address) => (await (await honua.geoparquet(address)).query()).features.length,
  "places.fgb": async (address) => (await openFlatGeobufSource(honua, address).query()).features.length,
  "places.pmtiles": async (address) => {
    const map = await mountMap(address);
    map.addLayer({ id: "dots", type: "circle", source: "places", "source-layer": "places" });
    await map.once("idle");
    return map.queryRenderedFeatures({ layers: ["dots"] }).length;
  },
  "quarters.tif": async (address) => {
    const map = await mountMap(address);
    await map.once("idle");
    const { width, height } = map.getCanvas();
    const canvas = new OffscreenCanvas(width, height).getContext("2d")!;
    canvas.drawImage(map.getCanvas(), 0, 0);
    return [...canvas.getImageData(width / 2, height / 2, 1, 1).data];
  },
};

declare global {
  /** What the application gets from one of the files, or why it gets nothing. */
  var readFile: (folder: string, name: string) => Promise<unknown>;
}

globalThis.readFile = (folder, name) => readers[name](`${folder}/${name}`).catch((error: Error) => error.message);
