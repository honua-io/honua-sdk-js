---
type: reference
title: "Provider-pluggable geocoding and routing"
description: "Provider-neutral geocoding and routing contracts with adapters for Nominatim, Photon, Pelias, OSRM, Valhalla and the Honua facade, plus the CLI."
resource: "honua://capability/geocoding.forward"
---
# Provider-pluggable geocoding and routing

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

> Status: **experimental** (`@experimental` JSDoc). Shapes may change in any
> minor release prior to `1.0.0`.

`@honua/sdk-js/geocoding` and `@honua/sdk-js/routing` expose provider-neutral
contracts — `GeocodingProvider` (`geocode` / `reverse` / `suggest`) and
`RoutingProvider` (`route`) — with first-party adapters for open-source
services. No Honua server is required: the Honua facade is just one provider
among several, and the same typed calls work against every adapter.

Three rules apply to every adapter:

1. **Explicit endpoints only.** Every third-party adapter requires a
   `baseUrl`. The SDK never bakes in a default third-party endpoint, so you
   cannot accidentally send production traffic to a community service whose
   usage policy you have not read.
2. **Declared capabilities.** Capability differences are declared on the
   provider and enforced by the SDK's existing capability policy: an
   unsupported operation throws `HonuaCapabilityNotSupportedError` under the
   default `"strict"` policy (or resolves empty under `"degraded"`).
3. **Attribution travels with results.** Every provider exposes
   `attribution` / `usagePolicyUrl`, and every result carries a `provenance`
   object identifying the provider and repeating those obligations, so hosts
   can render attribution wherever results surface.

## Capability matrix

| Provider | geocode | reverse | suggest | route | Notes |
|----------|---------|---------|---------|-------|-------|
| `honua` (facade) | ✓ | ✓ | ✓ | ✓ | Wraps `HonuaGeocodingClient` / the client-compat route solver; `isochrone` when the server's routing description lists it |
| `nominatim` | ✓ | ✓ | — (throws typed error) | | No typeahead endpoint; the OSMF policy forbids autocomplete traffic |
| `photon` | ✓ | ✓ | ✓ | | Typeahead-first engine |
| `pelias` | ✓ | ✓ | ✓ (`/v1/autocomplete`) | | Hosted instances usually need an `apiKey` |
| `osrm` | | | | ✓ | OSRM HTTP API v1, GeoJSON geometry; `matrix` through `/table` |
| `valhalla` | | | | ✓ | 1e-6 encoded polylines, decoded for you; `isochrone`, and `matrix` through `/sources_to_targets` |

## Geocoding

### Nominatim (geocode + reverse; no suggest)

```ts doc-test=compile
import { nominatimGeocodingProvider } from "@honua/sdk-js/geocoding";

const geocoder = nominatimGeocodingProvider({
  baseUrl: "https://nominatim.example.org",   // your instance
  userAgent: "my-app/1.0 (ops@example.org)",  // REQUIRED by the OSMF policy on the public instance
  email: "ops@example.org",                   // public-instance etiquette
});

const [best] = await geocoder.geocode("530 South King Street, Honolulu", { limit: 1 });
console.log(best.latitude, best.longitude, best.provenance.attribution);

const here = await geocoder.reverse(21.3059, -157.858); // latitude first
```

Capability miss, by declaration rather than by surprise:

```ts doc-test=skip reason="partial excerpt requires application host context"
import { HonuaCapabilityNotSupportedError } from "@honua/sdk-js";

try {
  await geocoder.suggest("honol");
} catch (error) {
  if (error instanceof HonuaCapabilityNotSupportedError) {
    // error.capability === "suggest", error.protocol === "nominatim"
  }
}
// Or opt into degraded mode: suggest() resolves to [] instead of throwing.
nominatimGeocodingProvider({ baseUrl, capabilityPolicy: "degraded" });
```

**Usage policy** (public `nominatim.openstreetmap.org`): absolute maximum of
1 request/second, a real `User-Agent` identifying your application, no
autocomplete traffic, and results must credit OpenStreetMap. Read
<https://operations.osmfoundation.org/policies/nominatim/> before pointing at
the public instance; self-host for anything heavier.
**Attribution**: `Data © OpenStreetMap contributors, ODbL 1.0`.

### Photon (geocode + reverse + suggest)

```ts doc-test=compile
import { photonGeocodingProvider } from "@honua/sdk-js/geocoding";

const photon = photonGeocodingProvider({ baseUrl: "https://photon.example.org" });
const hints = await photon.suggest("honol", { limit: 5 }); // typeahead-first engine
```

**Usage policy**: the komoot-operated `photon.komoot.io` is fair-use for
moderate volumes (see <https://photon.komoot.io/>); self-host for production.
**Attribution**: OpenStreetMap (ODbL), as above.

### Pelias (geocode + reverse + suggest via autocomplete)

```ts doc-test=compile
import { peliasGeocodingProvider } from "@honua/sdk-js/geocoding";

const pelias = peliasGeocodingProvider({
  baseUrl: "https://pelias.example.org",
  apiKey: process.env.PELIAS_API_KEY,          // hosted instances (e.g. geocode.earth)
  attribution: "© OpenStreetMap contributors; © OpenAddresses; Who's On First",
});

const hints = await pelias.suggest("honol");   // dedicated /v1/autocomplete endpoint
```

**Usage policy / attribution**: depends on the datasets your instance is
built from (OSM, OpenAddresses, Who's On First, geonames, …) and on your
hosting provider's terms. Override `attribution` / `usagePolicyUrl` to match;
see <https://github.com/pelias/documentation/blob/master/data-sources.md>.

### Honua facade

```ts doc-test=compile
import { HonuaGeocodingClient, honuaGeocodingProvider } from "@honua/sdk-js/geocoding";

const client = new HonuaGeocodingClient({ baseUrl: "https://your-honua-server.example" });
const provider = honuaGeocodingProvider(client); // geocode + reverse + suggest
```

Existing `HonuaGeocodingClient` code keeps working unchanged; the provider
wrapper exists so provider-neutral hosts (search UIs, the CLI, agents) can
treat Honua like any other provider.

## Routing

### OSRM

```ts doc-test=compile
import { osrmRoutingProvider } from "@honua/sdk-js/routing";

const router = osrmRoutingProvider({
  baseUrl: "https://osrm.example.org",
  profile: "driving", // or "foot", "bicycle", … as exposed by your instance
});

const route = await router.route([
  { longitude: -157.858, latitude: 21.306 },
  { longitude: -157.802, latitude: 21.262 },
]);
// route.geometry: [lon, lat][]  route.distanceMeters  route.durationSeconds  route.legs
```

**Usage policy**: the public demo (`router.project-osrm.org`) and the FOSSGIS
instances (`routing.openstreetmap.de`) are for light, non-commercial use — see
<https://routing.openstreetmap.de/about.html>. Self-host for production.
**Attribution**: `Route data © OpenStreetMap contributors, ODbL 1.0`.

### Valhalla

```ts doc-test=compile
import { valhallaRoutingProvider } from "@honua/sdk-js/routing";

const router = valhallaRoutingProvider({
  baseUrl: "https://valhalla.example.org",
  costing: "auto", // or "bicycle", "pedestrian", …
});
```

Leg shapes (Valhalla's 1e-6 encoded polylines) are decoded into plain
`[longitude, latitude]` geometry for you; `decodePolyline` is exported if you
need it directly.

**Usage policy**: the FOSSGIS community instance
(`valhalla1.openstreetmap.de`) expects fair use; self-host for production.
**Attribution**: OpenStreetMap (ODbL), as above.

### Travel-time polygons

Valhalla exposes the `isochrone` capability, and so does the Honua provider when the
server offers drive-time areas to the caller; OSRM exposes routes only. Configure an
endpoint you are entitled to use; the SDK does not select a public service or grant
permission to call one.

```ts doc-test=compile
import { valhallaRoutingProvider, requestIsochrone } from "@honua/sdk-js/routing";
const provider = valhallaRoutingProvider({ baseUrl: "https://routing.example.org" });
const result = await requestIsochrone(provider, {
  origin: { longitude: -156.47, latitude: 20.88 },
  minutes: [5, 15],
  travelMode: "auto",
  signal: new AbortController().signal,
});
console.log(result.contours, result.provenance.attribution);
```

Thresholds are one to four distinct positive limits, given as `minutes` or (where the
provider supports it) `meters`, never both. Valhalla takes minutes. Results contain each
requested contour as a WGS84 Polygon or MultiPolygon, sorted by minutes, with
provider attribution and policy metadata. Missing, clamped or malformed contours
fail explicitly; no empty or approximate reachability result is substituted.
Unsupported providers throw `HonuaCapabilityNotSupportedError` before fetching.
Caller cancellation and provider timeouts use the SDK's typed errors.

`requestTravelTimeAreas()` is the same request for callers that want to say so
in words rather than catch an error: it checks the provider's advertised
capabilities first and, when travel-time (drive-time) areas are not offered,
returns `{ status: "unsupported", capability: "isochrone", providerId }` without
making a request. Supported providers return `{ status: "ready", contours, unreachable?, provenance }`.
A server that refuses the request answers with a typed outcome instead of an error:
`"not-entitled"` (402), `"no-network"` (501, no road network to solve over) and
`"busy"` (503, with `retryAfterSeconds` when the server sends `Retry-After`).

### Honua drive-time areas

`connectHonuaRoutingProvider({ baseUrl, solve?, fetchFn?, timeoutMs?, signal? })` reads
the server's routing description (`GET /api/v1/routing`) and declares `isochrone` only
when the description lists it and reports the areas available to this caller. Requests
are checked against the bounds the description reports (limits per request, largest
minutes and meters, travel modes) before anything is sent, with a `RangeError` that
names the bound. SDK travel modes map to the server's names: `auto` to `driving`,
`pedestrian` to `walking`, `bicycle` to `cycling`, matched against the server's modes
ignoring case (a server that lists none takes the mode as sent). A server with no routing
description (404) still gives a route-only provider when `solve` is passed. An area the server returns with no
geometry (too little of the network is reachable within that limit) is listed in
`unreachable`, never drawn. Without `solve` the provider offers drive-time areas only;
`honuaRoutingProvider(solve)` stays route-only.

```ts doc-test=compile
import { connectHonuaRoutingProvider, requestTravelTimeAreas } from "@honua/sdk-js/routing";
const provider = await connectHonuaRoutingProvider({ baseUrl: "https://your-honua-server.example.com" });
const outcome = await requestTravelTimeAreas(provider, { origin: { longitude: -156.47, latitude: 20.88 }, minutes: [5, 10] });
if (outcome.status === "ready") console.log(outcome.contours, outcome.unreachable);
else console.log(`No travel-time areas: ${outcome.status}`);
```

These are configured-provider travel-time estimates, not evacuation guidance.
The emergency demo remains gated on an approved endpoint and an executed Maui
scenario; this SDK adapter alone does not establish operational suitability.
See the [Valhalla isochrone API](https://valhalla.github.io/valhalla/api/isochrone/).

### Closest facilities

`findClosestFacilities(provider, { origin, destinations, rankBy, routeCount, signal })`
ranks candidate destinations by network travel time (`rankBy: "travel-time"`,
the default) or network distance (`"travel-distance"`) and returns the full route
to the top `routeCount` (default 1) reachable destinations. It uses as few
requests as the provider allows: where the provider advertises `matrix` (OSRM,
Valhalla) one matrix request ranks every destination and only the top
destinations are routed; otherwise each destination is routed once and those
routes rank them. `method` and `requestCount` on the result say which happened.
Destinations the provider cannot reach have no `cost` and rank last; equal costs
are ordered by the other measure, then by request order. A failed route reports
`routeError` on its destination instead of failing the whole ranking.

```ts doc-test=compile
import { findClosestFacilities, osrmRoutingProvider } from "@honua/sdk-js/routing";
const provider = osrmRoutingProvider({ baseUrl: "https://osrm.example.org" });
const { facilities, method, requestCount } = await findClosestFacilities(provider, {
  origin: { longitude: -157.858, latitude: 21.306 },
  destinations: [
    { longitude: -157.84, latitude: 21.31, name: "Station 1" },
    { longitude: -157.82, latitude: 21.29, name: "Station 2" },
  ],
  routeCount: 1,
});
console.log(method, requestCount, facilities[0]?.destination.name, facilities[0]?.cost?.durationSeconds);
```

### Honua facade + client-compat bridge

```ts doc-test=skip reason="partial excerpt requires application host context"
import {
  honuaRoutingProvider,
  osrmRoutingProvider,
  routingProviderToCompatRouteProvider,
} from "@honua/sdk-js/routing";
import { RouteTaskCompat } from "@honua/sdk-js/client-compat";

// Wrap the existing Honua facade solver (the client-compat routeProvider shape)
// in the provider contract:
const honua = honuaRoutingProvider(myExistingRouteSolver);

// Or drive client-compat widgets (RouteTaskCompat / RouteLayerCompat /
// DirectionsCompat) with any RoutingProvider:
const task = new RouteTaskCompat({
  routeProvider: routingProviderToCompatRouteProvider(
    osrmRoutingProvider({ baseUrl: "https://osrm.example.org" }),
  ),
});
```

## CLI

```bash
# Default behavior (Honua locator) is unchanged:
honua geocode "530 South King Street" --limit 3

# Third-party provider — endpoint is always explicit:
honua geocode --provider nominatim --base-url https://nominatim.example.org "530 South King Street"
honua geocode --provider photon --base-url https://photon.example.org "Honolulu" --json
honua geocode --provider pelias --base-url https://pelias.example.org --api-key $PELIAS_KEY "Honolulu"

# Nominatim public-instance policy compliance:
honua geocode --provider nominatim --base-url https://nominatim.openstreetmap.org \
  --user-agent "my-app/1.0 (ops@example.org)" "Honolulu Hale"
```

Table output prints the provider's attribution and usage-policy URL after the
results; `--json` emits the normalized results with `provenance` stamped on
each row.

## Caching and rate limits

Suggest paths should debounce in the UI (see the typeahead example in the
`/geocoding` package docs). The SDK deliberately does **not** persist provider
results: most community usage policies (Nominatim in particular) prohibit
systematic caching/bulk harvesting, and provenance is recorded per result so
downstream stores can honor per-provider terms.
