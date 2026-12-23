import type { HonuaSource } from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import { type LayerName, layerUrl } from "../environment.js";
import type { ScenarioRun } from "./scenario-run.js";

const exportUrl = (layer: LayerName, format: string) =>
  `${layerUrl(layer)}/query?${new URLSearchParams({ where: "1=1", outFields: "*", f: format })}`;

/** Open the layer's file export. */
export async function openExport(run: ScenarioRun, layer: LayerName): Promise<HonuaSource> {
  const client = run.connect();
  if (run.parameters.source === "flatgeobuf-file") {
    return openFlatGeobufSource(client, exportUrl(layer, "fgb"));
  }
  return client.geoparquet(exportUrl(layer, "parquet"));
}
