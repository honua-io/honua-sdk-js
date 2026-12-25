/**
 * Open a local GeoJSON file in Node.js.
 * @packageDocumentation
 */

import { readFile } from "node:fs/promises";
import type { FeatureCollection } from "geojson";
import { parseFeatureJson } from "../feature-json.js";
import { createMemorySource } from "../feature-source.js";
import { createHttpTransport } from "../http.js";
import type { HonuaSource } from "../types.js";

export async function openLocalGeoJson<P extends Record<string, unknown> = Record<string, unknown>>(
  filePath: string,
  id?: string,
): Promise<HonuaSource<P>> {
  const text = await readFile(filePath, "utf8");
  const fc = parseFeatureJson(text) as unknown as FeatureCollection;
  return createMemorySource<P>({ id: id ?? filePath, features: fc }, createHttpTransport());
}
