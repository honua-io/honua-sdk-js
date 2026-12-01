---
type: reference
title: "Unified raster capability matrix"
description: "Client, server and end-to-end status for each raster source the unified raster facade handles: COG, ImageServer, OGC API Coverages, WCS, Zarr and NetCDF."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Unified raster capability matrix

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

The `@honua/sdk-js/cloud-native` facade records client, server, and end-to-end status
separately. `supported` is not inferred from a filename, endpoint family, or
injected adapter.

| Source | Client | Server | End to end | Executable operations |
| --- | --- | --- | --- | --- |
| Direct COG | Experimental | Not applicable | Experimental | Structural inspect, bounded pixel window, bands, no-data statistics, histogram, value inspect, MapLibre mount |
| ImageServer | Supported | Supported | Supported | Metadata, bounded bbox render, bands, rendering rule, identify, MapLibre/deck.gl image handoff |
| OGC API Coverages | Experimental | Supported | Experimental | Collection/domain/range metadata, bounded bbox retrieval, named range fields, MapLibre/deck.gl image handoff |
| WCS | Experimental | Supported | Experimental | DescribeCoverage, bounded bbox retrieval, named range fields, advertised-axis scaling, MapLibre/deck.gl image handoff |
| Direct Zarr | Experimental | Not applicable | Experimental | Structural inspect, bounded chunk window, bands, nodata, statistics, histogram, value inspect, MapLibre image handoff with fidelity and provenance |
| Zarr server facade | Experimental | Experimental | Unavailable | Discovery and metadata only; live server execution is a separate contract |
| NetCDF | Unavailable | Metadata only | Unavailable | No executable adapter yet |

`UNIFIED_RASTER_CAPABILITY_MATRIX` and `RASTER_FORMAT_MATURITY` use the canonical
`CloudNativeMaturity` vocabulary. Coverage/WCS operations reuse the bounded
clients from `@honua/sdk-js/cloud-native`; unsupported facade fields fail closed.
