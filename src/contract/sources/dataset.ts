import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { PmtilesArchiveDescription } from "../pmtiles.js";
import { addCapabilitySupport, normalizeCapabilityDescriptor } from "../source-capability-support.js";
import type {
  CapabilityAwareSource,
  CapabilityPolicy,
  CreateDatasetOptions,
  Dataset,
  Source,
  SourceDescriptor,
  SourceId,
} from "../types.js";
import { geoServicesFeatureSource } from "./geoservices-feature.js";
import {
  geoServicesGPServiceSource,
  geoServicesGeometryServiceSource,
  geoServicesImageSource,
  geoServicesMapServiceSource,
} from "./geoservices-map.js";
import { odataSource } from "./odata.js";
import { ogcFeaturesSource } from "./ogc-features.js";
import { ogcMapsSource, ogcRecordsSource, ogcTilesSource, pmtilesSource } from "./ogc-records.js";
import { stacSearchSource } from "./stac.js";
import { wfsSource } from "./wfs.js";
import { wmsSource, wmtsSource } from "./wms.js";

export interface DatasetAdapterSeeds {
  readonly pmtilesDescriptions?: ReadonlyMap<SourceId, PmtilesArchiveDescription>;
}

type StandardSourceFactory = <T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
) => CapabilityAwareSource<T>;

const STANDARD_SOURCE_FACTORIES: Readonly<Record<string, StandardSourceFactory>> = {
  grpc: geoServicesFeatureSource,
  "geoservices-feature-service": geoServicesFeatureSource,
  "geoservices-map-service": geoServicesMapServiceSource,
  "geoservices-image-service": geoServicesImageSource,
  "geoservices-geometry-service": geoServicesGeometryServiceSource,
  "geoservices-gp-service": geoServicesGPServiceSource,
  "ogc-features": ogcFeaturesSource,
  "ogc-tiles": ogcTilesSource,
  "ogc-maps": ogcMapsSource,
  "ogc-records": ogcRecordsSource,
  wms: wmsSource,
  wmts: wmtsSource,
  stac: stacSearchSource,
  wfs: wfsSource,
  odata: odataSource,
};

interface BuiltInSourceInput {
  readonly descriptor: SourceDescriptor;
  readonly client: HonuaClient;
  readonly policy: CapabilityPolicy;
  readonly seeds: DatasetAdapterSeeds;
}

function buildBuiltInSource<T>(input: BuiltInSourceInput): CapabilityAwareSource<T> | undefined {
  const { descriptor, client, policy, seeds } = input;
  if (descriptor.protocol === "pmtiles") {
    const preloaded = seeds.pmtilesDescriptions?.get(descriptor.id);
    return pmtilesSource<T>(descriptor, client, policy, preloaded ? { preloadedDescription: preloaded } : {});
  }
  const factory = STANDARD_SOURCE_FACTORIES[descriptor.protocol];
  return factory ? factory<T>(descriptor, client, policy) : undefined;
}

function indexSourceDescriptors(sources: readonly SourceDescriptor[]): Map<SourceId, SourceDescriptor> {
  const descriptors = new Map<SourceId, SourceDescriptor>();
  for (const input of sources) {
    const descriptor = normalizeCapabilityDescriptor(input);
    if (descriptors.has(descriptor.id)) {
      throw new Error(`createDataset: duplicate source id "${descriptor.id}"`);
    }
    descriptors.set(descriptor.id, descriptor);
  }
  return descriptors;
}

function createSourceResolver(options: CreateDatasetOptions, seeds: DatasetAdapterSeeds) {
  const { client, resolveSource } = options;
  const policy: CapabilityPolicy = options.capabilityPolicy ?? "strict";
  const handles = new Map<SourceId, CapabilityAwareSource>();

  return function resolve<T>(descriptor: SourceDescriptor): CapabilityAwareSource<T> {
    const cached = handles.get(descriptor.id);
    if (cached) return cached as CapabilityAwareSource<T>;

    const builtIn = buildBuiltInSource<T>({ descriptor, client, policy, seeds });
    const built =
      builtIn ?? (resolveSource?.(descriptor, { client, capabilityPolicy: policy }) as Source<T> | undefined);
    if (!built) {
      throw new HonuaCapabilityNotSupportedError("query", descriptor.protocol, descriptor.id);
    }
    const source = builtIn ?? addCapabilitySupport(built, descriptor);
    handles.set(descriptor.id, source as CapabilityAwareSource);
    return source;
  };
}

/**
 * Construct a protocol-neutral `Dataset` over a `HonuaClient`.
 */
export function createDataset(options: CreateDatasetOptions): Dataset {
  return createDatasetWithAdapterSeeds(options);
}

/** @internal Reuse metadata already reviewed by top-level connect() adapters. */
export function createDatasetWithAdapterSeeds(options: CreateDatasetOptions, seeds: DatasetAdapterSeeds = {}): Dataset {
  const { id, client, sources } = options;
  const descriptors = indexSourceDescriptors(sources);
  const resolve = createSourceResolver(options, seeds);
  let compatibilityPromise: Promise<boolean> | undefined;

  return {
    id,
    client,
    sourceDescriptors: [...descriptors.values()],
    source<T = Record<string, unknown>>(sourceId: SourceId): CapabilityAwareSource<T> | undefined {
      const descriptor = descriptors.get(sourceId);
      return descriptor ? resolve<T>(descriptor) : undefined;
    },
    sourceIds(): readonly SourceId[] {
      return [...descriptors.keys()];
    },
    isCompatible(): Promise<boolean> {
      if (options.skipCompatibilityCheck) return Promise.resolve(true);
      if (!compatibilityPromise) {
        compatibilityPromise = client
          .checkCompatibility()
          .then((status) => status.supported)
          .catch(() => false);
      }
      return compatibilityPromise;
    },
    supportsFeature(feature) {
      return client.supportsFeature(feature).catch(() => false);
    },
  };
}
