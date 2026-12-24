import { HonuaCapabilityNotSupportedError, type HonuaQuery, type HonuaSource } from "@honua/sdk";
import { type FlatGeobufDriverLike, openFlatGeobufSource } from "@honua/sdk/cloud-native";
import { queryAll } from "@honua/sdk/query";
import { type LayerName, layerUrl } from "../environment.js";
import { type ScenarioRun, describeError } from "./scenario-run.js";

const exportUrl = (layer: LayerName, format: string) =>
  `${layerUrl(layer)}/query?${new URLSearchParams({ where: "1=1", outFields: "*", f: format })}`;

const isLive = ({ parameters }: ScenarioRun) => parameters.source === "live";

interface FileReader {
  /** The package that an application installs, and that the SDK loads by itself. */
  readonly library: string;
  readonly loadLibrary: () => Promise<unknown>;
  readonly open: (run: ScenarioRun, layer: LayerName, driver?: unknown) => HonuaSource | Promise<HonuaSource>;
}

const FILE_READERS: Readonly<Record<string, FileReader>> = {
  "geoparquet-export": {
    library: "hyparquet",
    loadLibrary: () => import("hyparquet"),
    open: (run, layer, driver) => run.connect().geoparquet(exportUrl(layer, "parquet"), { driver }),
  },
  "flatgeobuf-file": {
    library: "flatgeobuf",
    loadLibrary: () => import("flatgeobuf/generic"),
    open: (run, layer, driver) =>
      openFlatGeobufSource(run.connect(), exportUrl(layer, "fgb"), { driver: driver as FlatGeobufDriverLike }),
  },
};

const isNotLoaded = (error: unknown, library: string) =>
  error instanceof HonuaCapabilityNotSupportedError && error.capability === library;

/** Read a row the way an application does. When the SDK cannot load its reader, pass the library in. */
async function openFile(run: ScenarioRun, layer: LayerName): Promise<HonuaSource> {
  const { library, loadLibrary, open } = FILE_READERS[run.parameters.source];
  const source = await open(run, layer);
  try {
    await source.query({ limit: 1 });
    run.observe({ readerLoaded: true });
    return source;
  } catch (error) {
    run.problems.push(`load the reader: ${describeError(error)}`);
    if (!isNotLoaded(error, library)) return source;
    run.observe({ readerLoaded: false });
    return open(run, layer, await loadLibrary());
  }
}

/** Open the layer, or its file export. */
export const openLayerOrFile = (run: ScenarioRun, layer: LayerName): Promise<HonuaSource> =>
  isLive(run) ? run.open(layer) : openFile(run, layer);

/** Every row with its object id. A file names no id column, so its rows are numbered and the object id is a property. */
export async function readIdentified(run: ScenarioRun, source: HonuaSource, query?: HonuaQuery) {
  const { features } = await queryAll(source, query);
  if (isLive(run)) return features;
  return features.map((row) => ({ ...row, id: String(row.properties.objectid) }));
}
