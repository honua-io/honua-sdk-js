import type { HttpTransport } from "./http.js";
import { loadOnce } from "./page-tracker.js";
import type { OpenOptions } from "./types.js";

export interface LayerDescription {
  readonly maxRecordCount?: number;
  readonly objectIdField?: string;
}

/** Reads, at most once, what a layer of a feature service says about itself. */
export function layerDescription(url: string, transport: HttpTransport, options: OpenOptions) {
  return loadOnce(async (): Promise<LayerDescription> => {
    const address = new URL(url);
    address.searchParams.set("f", "json");
    const { headers, signal } = options;
    const layer = await transport.json<LayerDescription>(address.href, { headers, headersFor: url, signal });
    return { maxRecordCount: layer.maxRecordCount, objectIdField: layer.objectIdField };
  });
}
