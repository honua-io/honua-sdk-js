import type { HonuaSource } from "@honua/sdk";
import { type FlatGeobufDriverLike, openFlatGeobufSource } from "@honua/sdk/cloud-native";
import * as flatgeobuf from "flatgeobuf/lib/mjs/geojson.js";
import * as hyparquet from "hyparquet";
import { type LayerName, layerUrl } from "../environment.js";
import type { ScenarioRun } from "./scenario-run.js";

const exportUrl = (layer: LayerName, format: string) =>
  `${layerUrl(layer)}/query?${new URLSearchParams({ where: "1=1", outFields: "*", f: format })}`;

/** Open the layer's file export. The readers are passed in, as the SDK asks for in a production bundle. */
export async function openExport(run: ScenarioRun, layer: LayerName): Promise<HonuaSource> {
  const client = run.connect();
  if (run.parameters.source === "flatgeobuf-file") {
    return openFlatGeobufSource(client, exportUrl(layer, "fgb"), { driver: flatgeobuf as FlatGeobufDriverLike });
  }
  return client.geoparquet(exportUrl(layer, "parquet"), { driver: hyparquet });
}
