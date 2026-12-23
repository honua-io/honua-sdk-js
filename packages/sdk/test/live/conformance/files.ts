import type { HonuaQuery, HonuaSource } from "@honua/sdk";
import { type FlatGeobufDriverLike, openFlatGeobufSource } from "@honua/sdk/cloud-native";
import { queryAll } from "@honua/sdk/query";
import * as flatgeobuf from "flatgeobuf/lib/mjs/geojson.js";
import * as hyparquet from "hyparquet";
import { type LayerName, layerUrl } from "../environment.js";
import type { ScenarioRun } from "./scenario-run.js";

const exportUrl = (layer: LayerName, format: string) =>
  `${layerUrl(layer)}/query?${new URLSearchParams({ where: "1=1", outFields: "*", f: format })}`;

const isLive = ({ parameters }: ScenarioRun) => parameters.source === "live";

/** Open the layer, or its file export. The readers are passed in, as the SDK asks for in a production bundle. */
export async function openLayerOrFile(run: ScenarioRun, layer: LayerName): Promise<HonuaSource> {
  if (isLive(run)) return run.open(layer);
  const client = run.connect();
  if (run.parameters.source === "flatgeobuf-file") {
    return openFlatGeobufSource(client, exportUrl(layer, "fgb"), { driver: flatgeobuf as FlatGeobufDriverLike });
  }
  return client.geoparquet(exportUrl(layer, "parquet"), { driver: hyparquet });
}

/** Every row with its object id. A file names no id column, so its rows are numbered and the object id is a property. */
export async function readIdentified(run: ScenarioRun, source: HonuaSource, query?: HonuaQuery) {
  const { features } = await queryAll(source, query);
  if (isLive(run)) return features;
  return features.map((row) => ({ ...row, id: String(row.properties.objectid) }));
}
