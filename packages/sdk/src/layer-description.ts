import type { HttpTransport } from "./http.js";
import { loadOnce } from "./page-tracker.js";
import type { OpenOptions } from "./types.js";

export interface LayerDescription {
  readonly rowLimit?: number;
  readonly objectIdField?: string;
}

interface ServiceLayer {
  readonly maxRecordCount?: number;
  readonly objectIdField?: string;
}

/** Reads, at most once, what a layer of a feature service says about itself. */
export function layerDescription(url: string, transport: HttpTransport, options: OpenOptions) {
  return loadOnce(async (): Promise<LayerDescription> => {
    const address = new URL(url);
    address.searchParams.set("f", "json");
    const { headers, signal } = options;
    const layer = await transport.json<ServiceLayer>(address.href, { headers, headersFor: url, signal });
    return { rowLimit: layer.maxRecordCount, objectIdField: layer.objectIdField };
  });
}
