import type { HonuaHttpTransport } from "./http-transport.js";
import type { HonuaClientOptions } from "./types.js";

export type PrintOutputFormat = "PDF" | "PNG32" | "JPG";

export interface PrintMapSpatialReference {
  readonly wkid?: number;
  readonly latestWkid?: number;
  readonly wkt?: string;
}

export interface PrintMapBbox {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
  readonly spatialReference?: PrintMapSpatialReference;
}

export interface PrintMapExtent {
  readonly extent?: PrintMapBbox;
  readonly scale?: number;
  readonly spatialReference?: PrintMapSpatialReference;
}

export interface PrintMapOperationalLayer {
  readonly id?: string;
  readonly title?: string;
  readonly url?: string;
  readonly opacity?: number;
  readonly visibility?: boolean;
}

export interface PrintMapExportOptions {
  readonly dpi?: number;
  readonly outputSize?: readonly [number, number];
}

export interface PrintMapLayoutOptions {
  readonly titleText?: string;
  readonly authorText?: string;
  readonly copyrightText?: string;
  readonly showLegend?: boolean;
}

export interface PrintMapDefinition {
  readonly mapOptions: PrintMapExtent;
  readonly operationalLayers?: readonly PrintMapOperationalLayer[];
  readonly exportOptions?: PrintMapExportOptions;
  readonly layoutOptions?: PrintMapLayoutOptions;
  readonly baseMap?: unknown;
}

export interface PrintLayoutElementInfo {
  readonly type?: string;
  readonly isVisible: boolean;
}

export interface PrintLayoutOptionsInfo {
  readonly titleText?: PrintLayoutElementInfo;
  readonly legendOptions?: PrintLayoutElementInfo;
  readonly scaleBarOptions?: PrintLayoutElementInfo;
  readonly copyrightText?: PrintLayoutElementInfo;
}

export interface PrintLayoutTemplateInfo {
  readonly layoutTemplate: string;
  readonly pageSize?: readonly [number, number];
  readonly pageUnits?: string;
  readonly frameSize?: readonly [number, number];
  readonly layoutOptions?: PrintLayoutOptionsInfo;
}

export interface PrintJobMessage {
  readonly type?: string;
  readonly description?: string;
}

export interface PrintServiceParameterInfo {
  readonly name?: string;
  readonly dataType?: string;
  readonly displayName?: string;
  readonly direction?: string;
  readonly defaultValue?: string;
  readonly choiceList?: readonly string[];
}

export interface PrintServiceInfo {
  readonly name?: string;
  readonly displayName?: string;
  readonly parameters?: readonly PrintServiceParameterInfo[];
}

export interface PrintJobSubmission {
  readonly jobId: string;
  readonly jobStatus: string;
}

export interface PrintJobStatus {
  readonly jobId: string;
  readonly jobStatus: string;
  readonly messages?: readonly PrintJobMessage[];
  readonly results?: Readonly<Record<string, { readonly paramUrl?: string }>>;
}

export interface PrintOutputFileResult {
  readonly paramName?: string;
  readonly dataType?: string;
  readonly url: string;
}

export interface PrintPollOptions {
  readonly pollIntervalMs?: number;
  readonly maxWaitMs?: number;
  readonly onProgress?: (status: PrintJobStatus) => void;
}

export interface PrintMapRequest {
  readonly map: PrintMapDefinition;
  readonly format?: PrintOutputFormat;
  readonly layoutTemplate?: string;
  /** Execution mode: `"sync"` calls `/execute`, `"async"` calls `/submitJob` + polls to completion. */
  readonly mode?: "sync" | "async";
  /** For sync mode: `"url"` requests `f=json` download URL (default), `"bytes"` streams binary directly. */
  readonly responseMode?: "url" | "bytes";
  readonly poll?: PrintPollOptions;
  readonly maxResponseBytes?: number;
  readonly signal?: AbortSignal;
}

export type PrintMapResult =
  | {
      readonly mode: "sync-url";
      readonly format: PrintOutputFormat;
      readonly layoutTemplate: string;
      readonly url: string;
      readonly messages: readonly PrintJobMessage[];
    }
  | {
      readonly mode: "sync-bytes";
      readonly format: PrintOutputFormat;
      readonly layoutTemplate: string;
      readonly bytes: Uint8Array;
      readonly contentType: string;
      readonly filename?: string;
      readonly messages: readonly PrintJobMessage[];
    }
  | {
      readonly mode: "async";
      readonly format: PrintOutputFormat;
      readonly layoutTemplate: string;
      readonly jobId: string;
      readonly jobStatus: string;
      readonly url?: string;
      readonly messages: readonly PrintJobMessage[];
    };

/** Structural transport subset used by {@link PrintingClient}. */
export type PrintingFetchTarget = Pick<HonuaHttpTransport, "pipelineFetch" | "pipelineRequestJson">;

export interface PrintingClientOptions {
  readonly taskPath?: string;
  readonly templatesTaskPath?: string;
  readonly maxResponseBytes?: number;
}

export type PrintingClientTarget = PrintingFetchTarget | HonuaClientOptions;
