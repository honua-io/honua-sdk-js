import { type HonuaClient, type HonuaQuery, type HonuaSource, type MountedMap, createHonua } from "@honua/sdk";
import type { EsriQueryParams } from "./esri-wire.js";

export interface FeatureLayerCompatOptions {
  readonly url: string;
  readonly client?: HonuaClient;
  readonly apiKey?: string;
}

/** Quarantined ArcGIS JS FeatureLayer compatibility adapter backed by @honua/sdk. */
export class FeatureLayerCompat {
  readonly url: string;
  private readonly client: HonuaClient;
  private readonly ownsClient: boolean;
  private sourcePromise?: Promise<HonuaSource<Record<string, unknown>>>;

  constructor(options: FeatureLayerCompatOptions) {
    this.url = options.url;
    this.ownsClient = !options.client;
    this.client = options.client ?? createHonua({ apiKey: options.apiKey });
  }

  private getSource(): Promise<HonuaSource<Record<string, unknown>>> {
    if (!this.sourcePromise) {
      this.sourcePromise = this.client.open(this.url);
    }
    return this.sourcePromise;
  }

  async queryFeatures(params: EsriQueryParams = {}) {
    const source = await this.getSource();
    const fields =
      typeof params.outFields === "string"
        ? params.outFields === "*"
          ? undefined
          : params.outFields.split(",").map((s) => s.trim())
        : params.outFields;
    const query: HonuaQuery = {
      where: params.where,
      fields,
      crs: params.outSR,
      limit: params.resultRecordCount,
      offset: params.resultOffset,
      includeGeometry: params.returnGeometry ?? true,
    };
    return source.query(query);
  }

  async dispose(): Promise<void> {
    if (this.ownsClient) {
      await this.client.dispose();
    }
  }
}

export interface MapViewCompatOptions {
  readonly container: string | HTMLElement;
  readonly layer: FeatureLayerCompat;
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly maplibre?: unknown;
}

/** Quarantined ArcGIS JS MapView compatibility adapter backed by @honua/sdk. */
export class MapViewCompat {
  private readonly options: MapViewCompatOptions;
  private mounted?: MountedMap;
  private readonly client: HonuaClient;

  constructor(options: MapViewCompatOptions, client?: HonuaClient) {
    this.options = options;
    this.client = client ?? createHonua();
  }

  async when(): Promise<MountedMap> {
    if (!this.mounted) {
      this.mounted = await this.client.mount(this.options.container, {
        source: this.options.layer.url,
        center: this.options.center,
        zoom: this.options.zoom,
        maplibre: this.options.maplibre,
      });
    }
    return this.mounted;
  }

  async destroy(): Promise<void> {
    await this.mounted?.dispose();
    await this.client.dispose();
  }
}
