import type { HonuaClient } from "@honua/sdk";
import type { BBox } from "geojson";

type TileHandler = (request: { url: string; type?: string }, abort: AbortController) => Promise<{ data: unknown }>;

export interface DrawnLayer {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly "source-layer"?: string;
  readonly paint?: Record<string, unknown>;
}

const cornersOf = ([west, south, east, north]: BBox) => ({
  getSouthWest: () => ({ lng: west, lat: south }),
  getNorthEast: () => ({ lng: east, lat: north }),
});

/** The parts of a map library that mounting raster and vector tile sources touches. */
export function createMapLibrary(visibleArea?: BBox) {
  const handlers = new Map<string, TileHandler>();
  const sources = new Map<string, Record<string, unknown>>();
  const layers: DrawnLayer[] = [];
  const areas: unknown[] = [];
  class Map_ {
    addSource = (id: string, source: Record<string, unknown>) => sources.set(id, source);
    getSource = (id: string) => sources.get(id);
    addLayer = (layer: DrawnLayer) => layers.push(layer);
    getLayer = (id: string) => layers.find((layer) => layer.id === id);
    removeLayer = (id: string) =>
      layers.splice(
        layers.findIndex((layer) => layer.id === id),
        1,
      );
    fitBounds = (area: unknown) => areas.push(area);
    getBounds = () => visibleArea && cornersOf(visibleArea);
    loaded = () => true;
    isStyleLoaded = () => true;
    on() {}
    off() {}
    once(_event: string, ready: () => void) {
      ready();
    }
    remove() {}
  }
  return {
    Map: Map_,
    handlers,
    sources,
    layers,
    areas,
    addProtocol: (scheme: string, handler: TileHandler) => handlers.set(scheme, handler),
    removeProtocol: (scheme: string) => handlers.delete(scheme),
    readTile(url: string) {
      return handlers.get(url.split("://")[0])!({ url, type: "arrayBuffer" }, new AbortController());
    },
  };
}

export function rangeServer(files: Readonly<Record<string, ArrayBuffer>>) {
  const requests: { path: string; key: string | null; range: string | null }[] = [];
  const serve: typeof fetch = async (address, init) => {
    const headers = new Headers(init?.headers);
    const range = headers.get("range");
    const path = new URL(String(address)).pathname;
    requests.push({ path, key: headers.get("x-api-key"), range });
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(range ?? "") ?? [];
    const file = files[path];
    const bytes = file.slice(Number(start), Number(end) + 1);
    const contentRange = `bytes ${start}-${Number(start) + bytes.byteLength - 1}/${file.byteLength}`;
    return new Response(bytes, { status: 206, headers: { "Content-Range": contentRange, ETag: '"v1"' } });
  };
  return { requests, serve };
}

interface ArchiveDescription {
  /** The number that the format gives the type of its tiles: 1 for vector tiles, 2 for PNG images. */
  readonly tileType?: number;
  readonly metadata?: unknown;
  /** West, south, east and north. */
  readonly bounds?: readonly number[];
}

/** An archive with one uncompressed tile at zoom 0. */
export function archiveWithOneTile(
  tile: Uint8Array,
  { tileType = 1, metadata = { vector_layers: [{ id: "parcels" }] }, bounds = [] }: ArchiveDescription = {},
): ArrayBuffer {
  const directory = Uint8Array.from([1, 0, 1, tile.length, 1]);
  const description = new TextEncoder().encode(JSON.stringify(metadata));
  const tileStart = 127 + directory.length + description.length;
  const bytes = new Uint8Array(tileStart + tile.length);
  bytes.set(new TextEncoder().encode("PMTiles"));
  const view = new DataView(bytes.buffer);
  view.setUint8(7, 3);
  view.setBigUint64(8, 127n, true);
  view.setBigUint64(16, BigInt(directory.length), true);
  view.setBigUint64(24, BigInt(127 + directory.length), true);
  view.setBigUint64(32, BigInt(description.length), true);
  view.setBigUint64(56, BigInt(tileStart), true);
  view.setBigUint64(64, BigInt(tile.length), true);
  view.setUint8(97, 1);
  view.setUint8(98, 1);
  view.setUint8(99, tileType);
  for (const [index, degrees] of bounds.entries()) view.setInt32(102 + index * 4, degrees * 1e7, true);
  bytes.set(directory, 127);
  bytes.set(description, 127 + directory.length);
  bytes.set(tile, tileStart);
  return bytes.buffer;
}

export const mountOn = (client: HonuaClient, library: unknown, source: string) =>
  client.mount({} as HTMLElement, { source: { url: source, id: `layer-${Math.random()}` }, maplibre: library });
