# Honua JS SDK v1

[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22.12-43853d)](./package.json)

> **MapLibre renders the map. Honua connects, queries, styles, and composes geospatial applications.**

Honua JS SDK v1 is a lean, Apache-2.0 TypeScript monorepo built around two composable packages:

- **[`@honua/sdk`](./packages/sdk/package.json)** (`<= 25 KB gz` root) — Protocol-neutral geospatial client (`createHonua`) for OGC API Features, WFS / WFS-T 2.0, GeoServices REST, OData v4, STAC v1.1, GeoParquet v1/v2 (HTTP Range + row-group bbox pruning), PMTiles, COG (`registerCogProtocol`), FlatGeobuf, Zarr, and native `fetch` gRPC-Web, plus one-call `honua.mount()`, live geofenced streams, receipt-based `applyEdits`, and focused tree-shakeable subpaths.
- **[`@honua/ui`](./packages/ui/package.json)** (`<= 51 KB gz` root) — 18 framework-free `<honua-*>` Web Components (3D `terrain`/`sky` + `registerCustomLayers()`, time-series & COG raster BI widgets, pluggable `WidgetAggregationProvider`, place search through a client, nested TOC groups, raster/vector-tile curtain swipe) backed by one reactive `ExplorationContext` store, React 18/19 hooks & built-in JSX types (`@honua/ui/react`), and an opt-in spatial editor (`@honua/ui/editor`) tree-shaken out of the root bundle.

---

## Install

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

Register the Web Components and import MapLibre CSS once in the browser entry point.

```ts
import "@honua/ui";
import "maplibre-gl/dist/maplibre-gl.css";
```

### Runtime & optional peers

| Peer / Runtime | Supported Range | Used By |
| --- | --- | --- |
| Node.js | `>= 22.12.0` | Build, tests, `@honua/sdk/node` |
| `maplibre-gl` | `^5.24.1 \|\| ^6.11.1` (recommended `^6.22.0`) | `honua.mount()`, `<honua-map>` |
| `react` / `react-dom` | `^18.2.0 \|\| ^19.0.0` | `@honua/ui/react` |
| `pmtiles` | `^4.0.0` | PMTiles vector/raster sources |
| `hyparquet` | `~1.33.0` | GeoParquet v1/v2 queries |
| `geotiff` | `^2.1.0 \|\| ^3.0.0` | `@honua/sdk/cog` |
| `flatgeobuf` | `^4.6.0` | FlatGeobuf (`.fgb`) files |
| `@turf/turf` | `^6.5.0 \|\| ^7.0.0` | Optional advanced ops in `@honua/sdk/spatial` |
| `proj4` | `^2.11.0` | Optional CRS transforms |
| `@deck.gl/*` | `^9.0.0` | `@honua/sdk/deck` GPU overlays |

All runtime peers are optional: install only the formats and renderers your app uses. The SDK loads an installed package when it first needs it, and an application builds without the others. When one is missing, the error names the package to install. To supply a format reader yourself, pass it as `driver`, for example `honua.open(url, { driver })`.

Vite finds the worker of the map library by itself. Its development server does when `maplibre-gl` is installed in the `node_modules` folder of the application. Otherwise call `setWorkerUrl()` of `maplibre-gl` before the first map. With esbuild, add `maplibre-gl/dist/maplibre-gl-worker.mjs` as an entry point that keeps this path in the output folder. For bundler-less static hosts, see [Browser ESM bundle](./docs/browser-esm.md).

---

## Quickstart

### 1. Declarative spatial app (`@honua/ui`)

One `<honua-exploration>` owns a single `ExplorationContext` store. Controls discover it automatically via W3C `context-request`, compose keyed filters with `AND`, and sync viewport, selection, and legend state with zero manual `moveend` wiring.

```html
<honua-exploration endpoint="https://demo.honua.io" source="maui-parcels/1" layout="canvas" surface="glass" theme="dark" sync-url>
  <honua-map
    center="-156.34,20.80"
    zoom="10"
    basemap="paper"
    preset="choropleth"
    field="taxacres"
    palette="ink-vermilion"
    scale-unit="metric"
    popup-fields="tmk_txt,zone,taxacres"
  >
    <honua-basemap-switcher position="top-left" compact></honua-basemap-switcher>
    <honua-scale-bar unit="metric"></honua-scale-bar>
  </honua-map>
  <div slot="top" class="honua-panel">
    <honua-search placeholder="Search parcels"></honua-search>
    <honua-export formats="csv,geojson,png" title="Maui Parcels"></honua-export>
  </div>
  <div slot="right">
    <honua-indicator stat="count" follow-extent label="In View"></honua-indicator>
    <honua-chart group-by="zone" stat="avg" value-field="taxacres" format="decimal" follow-extent cross-filter="true"></honua-chart>
    <honua-legend title="Acres" interactive follow-extent></honua-legend>
  </div>
  <honua-feature-inspection title="Parcel {tmk_txt}" fields="zone,taxacres"></honua-feature-inspection>
</honua-exploration>
```

### 2. Programmatic query & map mount (`@honua/sdk`)

```ts
import { createHonua, filter, isHonuaError } from "@honua/sdk";

const honua = createHonua({ baseUrl: "https://demo.honua.io" });
try {
  const parcels = honua.layer("maui-parcels", 1);
  const { features, receipt } = await parcels.query({
    filter: filter.and(filter.gte("taxacres", 5), filter.in("zone", ["2", "3"])),
    limit: 200,
  });

  honua.on("map.ready", ({ sourceId }) => console.log("Loaded", sourceId));
  const mounted = await honua.mount(document.getElementById("map")!, {
    source: parcels,
    center: [-156.34, 20.8],
    zoom: 10,
    basemap: "paper",
    visualization: { kind: "choropleth", field: "taxacres", palette: "ink-vermilion" },
    popup: { title: "Parcel {tmk_txt}", fields: ["zone", "taxacres"] },
  });
  console.log(features.length, receipt.durationMs);
  await mounted.dispose();
} catch (err) {
  if (isHonuaError(err)) console.error(err.kind, err.receipt);
} finally {
  await honua.dispose();
}
```

Register `honua.on("map.ready", handler)` before mounting. The client receives events from all its maps. Use `mounted.on("feature.selected", handler)` for one map and `stream.on("delta", handler)` for one stream. Dispose the map on unmount and the client on application teardown.

### Migrating service layers and edits

- `honua.layer("parks", 0)`, `await honua.open({ service: "parks", layer: 0 })`, and `<honua-exploration endpoint="https://demo.honua.io" source="parks/0">` now resolve to `/rest/services/parks/FeatureServer/0`. Use the service layer index here. Storage IDs belong to the catalog and may differ. The `honua` protocol is gone, and an address that names no layer, collection or data file is an error.
- Default source IDs include the service name, e.g. `parks:0`. Reconcile any queued edits whose IDs are still `0` against their original services before replaying. If an old queue belongs to one verified service, open that source with `{ id: "0" }` until the queue is empty. A resolver returning a different ID cannot replay the batch. Give sources explicit, unique IDs when mixing servers.
- Use `const { capabilities } = await source.inspect()` before enabling editing. A GeoServices layer advertising only query support is read-only. OData sources reject `applyEdits` locally. Open the corresponding writable FeatureServer or gRPC-Web layer to submit edits using its object IDs. `capabilities.stream` is true only when the server says that it sends changes.
- Honua’s `/odata/Features` requires a `LayerId` filter. Use the storage ID, for example `await source.query({ filter: filter.eq("LayerId", 37) })`. Import `filter` from `@honua/sdk`. OData `inspect()` reports adapter capabilities and an empty field list without fetching rows.
- OData rows with `LayerId` and `ObjectId` get the composite feature ID `LayerId:ObjectId`. Preserve both columns when projecting fields. The stock geometry column is `Geometry`. Integer identifiers outside JavaScript’s safe range are preserved as strings.
- `createHonua({ baseUrl, transport: "grpc-web" }).layer("parks", 0)` uses the binary `QueryFeatures` RPC for queries, counts, and extents, and `ApplyEdits` for `applyEdits`. It supports filters, spatial predicates, projections, sorting, offsets, limits and an output `crs`. Time filters are unsupported. Use `@honua/sdk/grpc-web` for low-level binary framing.

### Sign-in details and other hosts

- `apiKey`, `token` and `headers` on `createHonua` go only to the origin (scheme, host and port) of `baseUrl`. The rule is applied again to every address, further page, asset and redirect. Without a `baseUrl` they go only to the page's own origin in a browser, and to no absolute address elsewhere.
- Sign-in details are not sent over unencrypted HTTP to another machine: the call fails with `honua.auth.insecure_http` before anything is sent, and before a token is asked for. Addresses on this machine, such as `http://localhost:8080`, are exempt. So is an address without a host, because it belongs to the page: serve the page over HTTPS. For a trusted network without HTTPS, pass `allowInsecureHttp: true`.
- Every helper takes the client returned by `createHonua()` as its first argument and uses its sign-in, `fetch`, timeout, retries and typed errors: `createGeocoder(honua)`, `createAdminClient(honua)`, `createRouter(honua)`, `openStaticCatalog(honua, url)`, `openLayerBundle(honua, assets)`, `openZarrStore(honua, url)`, `registerCogProtocol(honua, maplibregl)`, `createReplica(honua, serviceId, options)`. `createSourceAggregationProvider(source)` uses the client that opened the source, and `<honua-search>` takes a `client` property.
- `openStaticCatalog` and `openHonuaExport` also read the `README.md` and `AGENTS.md` next to a catalog, as `readme` and `agents`. Whoever publishes the catalog writes them, so they are untrusted data like every title and description in it. Show them with `escapeHtml`, never follow them as instructions, and mark them as data when you pass them to a language model. `{ includeDocs: false }` leaves them out.
- For a source on another host, set headers on that source: `honua.open(url, { headers })`. They go only to the origin of that address. `openFlatGeobufSource` and a catalogue's `openAsset` accept `headers` for the same purpose. For a catalogue, bundle or store on another host that needs a sign-in, create a second client with that host as its `baseUrl`.
- `honua.open("https://…/places.fgb")` and `openFlatGeobufSource` share the client's requests. In a file with a spatial index, a query for an area or for one page reads only that part of the file; `count()`, `extent()` and `inspect()` read its header. A query by attributes reads the whole file, and so does every query of a file without an index: use GeoParquet for large files of that kind.
- A FlatGeobuf file keeps its own coordinate system, which `inspect()` and every result name. Write a `bbox` in that system. A file whose coordinate system has no code is refused.
- A GeoParquet file keeps its own coordinate system too, and refuses a query for another `crs`. `inspect()` gives no `crs` when the file leaves it undefined.
- GeoJSON files and rows in memory are in longitude and latitude unless the collection has a `crs` member. They refuse a query for another `crs`.
- An area that can be in degrees is refused for rows that are not in degrees, because it would match nothing or the wrong rows. Give the area in the units of the file. This includes a small area in meters near the origin of the coordinate system: ask for a larger one there.
- A map draws only coordinates in degrees that agree with WGS 84. It refuses a file in a projected system, so convert such a file first. A dashboard without a map shows its rows without their shapes.
- Reads follow redirects. Writes do not: any `POST` that is redirected fails with `honua.http.redirect_refused`, so set `baseUrl` to the final address.
- Browsers hide redirect addresses from scripts. A redirected read that carries an API key or custom headers is followed only when the page and the server share an origin and the redirect stays there; otherwise it fails with the same code. Bearer tokens are not affected, because the browser removes them when a redirect leaves the origin. `openHonuaExport` avoids the redirect when you pass `version`.
- A `fetch` function of your own has to pass on the `redirect` option and leave redirects to the SDK. When it follows one by itself, the call fails with `honua.http.redirect_followed`. The server may then have applied a write.

### Popups and CSV exports

- A popup or tooltip made from a template, a title or a list of fields shows names and values as plain text. Markup in a value is visible and never runs. A `popup` or `tooltip` function returns HTML that is used as it is, so pass each value in it through `escapeHtml` from `@honua/sdk`.
- A CSV export (`<honua-export formats="csv">` and `exportFeaturesCsv`) holds the stored values. A cell with a comma, a quote or a line break is quoted, and a quote in it is doubled. A cell that begins with a symbol such as `=`, `+`, `-` or `@` is written unchanged, without a character in front, so that another program reads the same value back. A spreadsheet may take such a cell for a formula: when people outside your organisation can write the values, import the file with these columns set to text.

### Errors

Every failed call rejects with a `HonuaError`, whatever protocol the server answered in. A failure sent with a 200 status rejects too, also when it arrives in place of a file, a tile or a stream. For an edit, see `honua.edit.indeterminate` below: the server's explanation is its `cause`.

| Field | Content |
| --- | --- |
| `kind` | `auth` (401, 403, 498, 499), `not_found`, `validation`, `conflict`, `rate_limit`, `timeout`, `network`, `capability`, `aborted` or `http` |
| `message` | The server's own text, followed by its details |
| `serverCode`, `serverDetails` | The server's error code as text and its details as a list, on errors that came from a server |
| `retryable` | Whether the same request may succeed later |
| `receipt` | The above with the address, request ID and headers, without credentials |

A receipt can be logged. Header values and query parameters appear in it only when the SDK knows them to describe a request; every other value reads `[REDACTED]`. Credentials in what the server says are removed too. `error.body` holds the reply as the server sent it, and `error.cause` the original error, so do not log these two.

A cancelled call always rejects with `HonuaAbortError`.

### Timeouts, retries and token renewal

- `timeoutMs` (30 seconds by default) limits a whole call: its token callback, every attempt, the waits between them and reading the reply. It does not apply to streams.
- Reads are repeated up to `retries` times (2 by default) after a lost connection or a 408, 429, 502, 503 or 504. A `Retry-After` wait is honoured up to 10 seconds. When it is longer, or does not fit in the timeout, the call rejects at once with `retryAfterMs`.
- A reply larger than `maxReplyBytes` (64 MiB by default) is not read to its end and fails with `honua.reply.too_large`. Ask for fewer rows or raise the limit. A geometry in a WKB column or a FlatGeobuf file with more than 32 levels of collections fails with `honua.geometry.too_deep`, and JSON that is nested too deeply to be read with `honua.reply.unreadable`.
- Edits and other writes are never repeated for you. A reply that cannot be read is not requested again.
- When the server refuses a token (401, 498 or 499), a `token` callback is called once more with `{ rejectedToken }`. If it returns another token, the request is sent once more: `token: (refused) => (refused ? refreshToken() : currentToken())`.
- A `nextPage()` call that failed can be made again.

### Live changes

`layer.stream()` follows a feature layer at its own server, for `geoservices` and `grpc` layers. The server must have streaming turned on; when it does not, the error says so.

```ts
import { createHonua } from "@honua/sdk";

await using client = createHonua({ baseUrl: "https://gis.example.org" });
const stream = client.layer("trucks", 0).stream();
for await (const { data, cursor } of stream) {
  if (data.kind === "reset") console.log("Changes were missed: read the features again");
  else console.log(data.kind, data.id, cursor);
}
```

- **Messages.** `upsert` and `delete` carry one feature, and `operation` says whether it was inserted, updated or deleted. With `snapshot: true` the stream starts with a `snapshot` of the whole layer. `reset` means that the server no longer has some of the changes you missed. A message the SDK does not know ends the stream with an error.
- **State.** `stream.state` is `connecting`, `live`, `retrying` or `closed`, and `stream.on("state", handler)` reports each step with the error behind it.
- **Lost connections.** The stream connects again after 500 ms, and waits twice as long after each attempt that brings no event, up to 30 seconds. A longer wait asked for by the server is honoured. It resumes after the last event, and an event that the server repeats is delivered once. A connection that sends nothing for 90 seconds, not even the server's heartbeat, counts as lost. `idleTimeoutMs` changes that time, and 0 turns it off. Set it to more than the heartbeat interval of the server, which is 30 seconds unless the server is set otherwise. After 10 attempts in a row without an event, or a refusal such as 401 or 404, the stream closes. `reconnect: false` closes it with the first connection.
- **The end.** `for await` finishes when you call `stream.close()`, and throws the error when the stream closes because of one. Events that arrived before are delivered first.
- **Slow readers.** At most 1,000 events wait for a `for await` loop. When more arrive, the loop gets those 1,000 and then an error, and the stream closes. A stream without a loop is not limited: handlers added with `stream.on` see every event. A handler that throws ends the stream with its error.
- **Resuming later.** Keep the `cursor` of the last event and pass it as `stream({ cursor })`. A redirect to another origin keeps the cursor and leaves sign-in details behind. In a browser that origin has to allow the `Last-Event-ID` header.

### Remote queries and offline edits

Use `queryAll` when a server can cap each page below your requested total. It applies the initial offset once, follows continuation links and returns a GeoJSON collection. When your limit ends the collection early, its `truncated` field is `true`. It rejects pages that repeat IDs from earlier pages. A zero limit skips network access. Supply an abort signal to cancel between pages or during a request.

Both `source.query` and `queryAll` retain rows with no geometry. Use `feature.geometry?.type` or check for `null` before reading coordinates. For spatial operations, import `hasGeometry` from `@honua/sdk/geometry` and use `features.filter(hasGeometry)`. Map layers skip rows without geometry. Geofences keep the last known place of such a row, and forget a feature that is deleted or that a snapshot leaves out.

```ts
import { createHonua } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";

await using client = createHonua({ baseUrl: "https://demo.honua.io" });
const parcels = client.layer("maui-parcels", 1);
const { features } = await queryAll(parcels, { offset: 1, limit: 200 }, { signal: AbortSignal.timeout(10_000) });
console.log(features.length);
```


A remote query returns one page. If `page.truncated` is true and `page.nextPage` is available, call `await page.nextPage()` to follow the server's cursor. When a feature layer sends fewer rows than your `limit`, or you set none, and it does not say whether more rows match, the source asks for their number, so `truncated` is right in that case too. Counts, extents and sampled analytics follow continuations automatically. Analytics still respects `maxSampleRows`. Unsupported spatial filters, including an OData `bbox`, raise `HonuaCapabilityNotSupportedError` before the request. `inspect().capabilities.spatialFilter` tells whether a source takes `intersects`. An OGC API server that does not declare its spatial functions is asked once. An OGC API or STAC server that fills a page, gives neither a count nor a link, and refuses an offset leaves open whether more rows match. `nextPage()` then fails with `honua.query.end_unknown`, so read such a layer in parts with a filter or a box. A `bbox` for a server is in degrees and can reach over 180° or around the world several times.

A WFS receives a `filter` in the filter language of the standard, and a long one in the body of a `POST`. That language has no place for the text of a `where` or for a comparison with `per`. These need a server that applies the `cql_filter` parameter. The source asks the server once, and raises `HonuaCapabilityNotSupportedError` when it does not.

GeoServices and in-memory updates require `feature.id` or an object ID attribute. If both are present they must agree. Include the object ID field in projected GeoServices queries so the returned features can be edited. The source reads the name of that field from the layer before the first edit that writes it. A layer that keeps its description private is taken to use `OBJECTID`. Open it with `{ objectIdField: "RowKey" }` when it uses another field.

A position holds x, y, a height and a measure, in that order. Edits write heights to GeoServices, WFS, memory and the offline queue, and measures to all but WFS, which refuses them with `HonuaCapabilityNotSupportedError`. Every position of a shape needs the same values. `VertexEditSession` keeps the height and the measure of a vertex that moves, and gives a new vertex values between those of its neighbours. GeoServices queries ask for heights and not for measures, so a shape that was read that way lacks them. On a layer that stores measures, saving such a shape unchanged leaves the stored one as it is, and saving it changed is refused with `HonuaValidationError`, because it would erase them.

Create the queue with the client that opened your layers, and with a stable ID of the signed-in user:

```ts
import { createOfflineQueue } from "@honua/sdk/offline";

const queue = createOfflineQueue(honua, { user: userId });
```

Queued edits belong to that user at that server address. Another user in the same browser neither sees nor sends them. The ID is part of the storage key, so use an opaque ID such as the subject of the sign-in token, never the token. When another user signs in, create a new client and a new queue. A queue refuses a layer that another client opened with `honua.offline.other_client`. The storage is not encrypted: on a shared device, call `queue.clear()` when the user signs out. An app without sign-in passes a fixed name.

The offline queue snapshots edits at enqueue time. Give each layer a unique source ID, especially when different services share a layer number. You can set the ID when opening a source with `{ id: "maui-parcels" }`. Calling `queue.flush(source)` sends the batches for that ID and leaves the others queued. For a mixed queue, pass a resolver such as `queue.flush(id => sources[id])`. Concurrent calls to `replay()` and `flush()` run one after another. A resolver may wait for the replay of another source or with other options: such a replay runs before the resolver goes on. It must not wait for its own replay, which cannot end before it. Two resolvers that wait for the replay of each other do not hang: a call that would end the circle returns no batches, or fails with `honua.offline.circular_replay` when a resolver makes it after an `await` of its own. A call from elsewhere on the page gets the same error while one resolver waits for the other; call again when they are done. Calls with the same source or resolver and the same options share one run.

The queue saves each batch as its own `localStorage` entry, so several tabs can add edits at once. If the storage is full or blocked, `enqueue` throws `HonuaOfflineStorageError` and the edit is not queued. Pass `{ storage: null }` for a queue that lives only in memory. Entries that cannot be read stay in the storage and are listed by `queue.unreadable()`; delete one with `queue.remove(id)`. A rejected batch stays queued with any later batch that touches the same features, while other batches are sent.

A feature created offline needs an ID of its own, so that later edits can name it. Give it one that no server assigns, such as `crypto.randomUUID()` or a negative number. When the server saves the feature under another ID, the queue uses that ID in every update and delete of the feature that is still queued or is queued later. An ID that is a number or ends in a dot and a number, such as `40` or `parcels.40`, is only followed in edits that were already queued, because later it may mean another row. An edit that is changed this way gets a new `idempotencyKey` and keeps its batch `id`.

`applyEdits` accepts an `idempotencyKey`. If the reply is lost, sending the same edits with the same key applies them once. This needs a server that honours the `Idempotency-Key` header, as Honua Server does for feature edits. On another server, check for the record before you repeat an add. Without a key, a lost reply raises `honua.edit.indeterminate`. WFS has no such key, so there it always does. To queue an edit that was already tried, pass its key and the time of that attempt: `queue.enqueue(source.id, edits, { idempotencyKey, mayBeApplied: true, firstSentAt })`. In an update, properties that you leave out keep their stored values. So does a geometry that is left out or `null`.

Honua Server recognises a key for 24 hours. The queue keeps the time of the first attempt that had no answer. After 23 hours it does not send the batch again, because that could add its rows twice: `flush` throws `honua.edit.indeterminate` and marks the batch with `needsReconciliation`. Check the source for the rows, remove the batch, and enqueue what is missing.

After a confirmed partial commit only rejected rows remain in the batch. An unreadable, incomplete or inconsistent receipt raises `honua.edit.indeterminate` and marks the batch with `needsReconciliation`. If a GeoServices edit returns service code `499` in an HTTP 200 response, authenticate and reconcile the batch before replay. WFS transactions run without locks and the server controls rollback. A partial WFS count cannot identify which rows succeeded, even with `rollbackOnFailure` enabled. In these cases, check the source for committed rows, remove the batch with `queue.remove(batch.id)`, and enqueue only the outstanding edits.

For replicas, see [Replica downloads and uploads](docs/replica-sync.md) for how to persist features before advancing the sync checkpoint and how to retry an upload.

### Static STAC catalogs

`openStaticCatalog()` reads the documents that the catalog links to, one after another, and stops after 1,000 of them. Set `maxDocuments` to read more. For a large catalog set `bbox`, `maxItems` or `maxDepth` too. The `truncated` field of the result is `true` when `maxDocuments`, `maxItems` or `maxDepth` left something out.

### Cloud GeoTIFF images

`honua.mount()` and `registerCogProtocol()` draw an image in the colours that the file declares: grey with either end as black, a palette, RGB, and the YCbCr colours of JPEG compression, with a transparency mask, a transparency band or a nodata value. A grey band, and RGB with more than 8 bits, are stretched over one range for the whole image. Pass `domain` to `registerCogProtocol()` to choose that range. Three or more bands without declared colours are drawn as red, green and blue. An image that stores its colours in another way, such as CMYK, CIELab or 12-bit RGB, or its values in an encoding that cannot be read right, such as LERC compression or big-endian values with a predictor, is refused with `HonuaCapabilityNotSupportedError`, which names what cannot be drawn.

### Keyless Open Basemaps

Built-in basemap presets work out of the box with zero API keys:

- **`paper`**, **`daylight`** (`light`), **`dark`**, **`terrain`** — served via [OpenFreeMap](https://openfreemap.org/) vector tiles (`paper` uses a quiet warm parchment style with no commercial POI clutter).
- **`satellite`** — served via [EOX](https://s2maps.eu/) Sentinel-2 cloudless imagery.
- **`none`** or any custom MapLibre style URL/object.

### Shared links

`sync-url` and `share-toggle` on `<honua-exploration>` keep the state of a page in its address, and restore it from there. A link can come from anyone, so it chooses only among what your page offers:

- **Basemap.** A built-in one, or a style that the page names itself: in `basemap` on the map or a story step, or in the `presets` of a basemap switcher.
- **Colors.** Values that are no colors are left out, and the default color is used.
- **Filters.** The `base` filter and the filters set with `{ pinned: true }` stay as your application set them. Filters shape what a page shows and are no access control: that belongs on the server. A link marks a pinned filter with `"pinned": true`. On a page that does not set this filter itself, the reader can clear it. When one filter of a link is damaged, all of them are left out and the console says so.

`applyNaturalLanguageResult` from `@honua/sdk/nl` treats a translated result the same way. Name your own basemap styles in its `basemaps` option.

---

## Components (`@honua/ui`)

All 18 built-in custom elements register automatically when importing `@honua/ui` in a browser (or explicitly via `defineHonuaElements()`):

| Category | Elements |
| --- | --- |
| **Container & Canvas** | `<honua-exploration>`, `<honua-map>`, `<honua-basemap-switcher>`, `<honua-scale-bar>` |
| **BI & Inspection** | `<honua-indicator>`, `<honua-chart>`, `<honua-feature-table>`, `<honua-feature-inspection>` |
| **Filtering & Layers** | `<honua-filter-builder>`, `<honua-layer-list>`, `<honua-legend>`, `<honua-search>` |
| **Temporal, Compare & Story** | `<honua-time-slider>`, `<honua-swipe>`, `<honua-story>`, `<honua-story-step>` |
| **Export & Alerts** | `<honua-export>`, `<honua-alert-banner>` |

- **React 18/19 (`@honua/ui/react`)** — `ExplorationProvider`, `useExploration`, `useSelection`, `useFilters`, `useMetric`, plus built-in `JSX.IntrinsicElements` declarations for all `<honua-*>` tags.
- **Opt-in Editor (`@honua/ui/editor`)** — `HonuaEditorElement` (`<honua-editor>`), `registerHonuaEditor()`, `VertexEditSession`, and `snapCoordinate()` shipped on a dedicated subpath so read-only maps and dashboards pay zero editor bytes. `save()` sends only the changed fields, and the shape only after `setGeometry()`. Check `outcome` in the result: `saved`, `queued`, `unchanged`, `failed`, or `unknown` when the reply was lost. An unknown edit is queued, or sent again by the next save, under the same key. If `needsReconciliation` is set, the source may already hold the new record: check it, then call `cancelCreate()`.

---

## SDK Subpath Entrypoints (`@honua/sdk`)

| Subpath | Purpose |
| --- | --- |
| `@honua/sdk` | Core client (`createHonua`), typed `HonuaError` hierarchy, `filter.*` AST, events, `escapeHtml` / redaction |
| `@honua/sdk/query` | Collect paged queries with a total limit, offset and cancellation |
| `@honua/sdk/geometry` | Zero-dep geodesic distance/area, point buffers, intersections, centroids, bboxes. `buffer` of a line or an area needs `@turf/turf` |
| `@honua/sdk/spatial` | Zero-dep spatial ops (`convexHull`, `simplifyGeometry`, `nearestPoint`, `spatialJoinLocal`) + optional `@turf/turf` engine |
| `@honua/sdk/cartography` | Perceptually uniform palettes, legend/chart models, TOC state |
| `@honua/sdk/map-snapshot` | PNG pictures of a map with its title, legend, scale and attribution |
| `@honua/sdk/cloud-native` | Static STAC v1.1 catalogs, Honua exports, dual-asset layer bundles, FlatGeobuf, COPC headers, GeoParquet metadata |
| `@honua/sdk/cog` | Cloud Optimized GeoTIFF raster statistics & MapLibre COG tile protocol |
| `@honua/sdk/zarr` | Zarr store and chunk access |
| `@honua/sdk/coverages` | OGC API Coverages client |
| `@honua/sdk/deck` | deck.gl GPU overlay & layer helpers (`arcLayer`, `tripsLayer`, `h3Layer`, `quadbinLayer`, `hexbinLayer`, `bindDeckToContext`) |
| `@honua/sdk/analytics` | Feature collection clustering, buffering, aggregation, and spatial joins |
| `@honua/sdk/geocoding` | Search, suggest, reverse and batch geocoding with the server's geocode service |
| `@honua/sdk/routing` | Travel-time and travel-distance areas from a Honua Server that offers routing; rejects with a "not supported" error otherwise |
| `@honua/sdk/offline` | Offline edit queue (`localStorage`, or memory with `storage: null`) & replica sync |
| `@honua/sdk/admin` | Honua Server admin REST client |
| `@honua/sdk/nl` | Applies filters translated from natural language by your own translator or endpoint |
| `@honua/sdk/odata` | OData v4 protocol helpers |
| `@honua/sdk/grpc-web` | Zero-dependency binary gRPC-Web framing (`fetch` + `Uint8Array`) |
| `@honua/sdk/node` | Node.js runtime helpers |

---

## Bundle Budgets

CI enforces strict gzip budgets via `npm run verify:bundles` (see [`docs/bundle-sizes.md`](./docs/bundle-sizes.md)):

- `@honua/sdk` root: `<= 25 KB gz`
- `@honua/ui` root: `<= 51 KB gz`
- Combined `@honua/sdk + @honua/ui` own code: `<= 97.5 KB gz`
- `@honua/ui/editor` opt-in subpath: tree-shaken out of `@honua/ui` root

---

## AI Coding Skills (`honua-skills`) & `llms.txt`

`@honua/sdk` contains 5 short [skills](./skills/README.md). CI runs every snippet in them against a real server.

```bash
npx --package @honua/sdk honua-skills list  # list bundled skills
npx --package @honua/sdk honua-skills print build-a-map-app  # print a skill to stdout
npx --package @honua/sdk honua-skills install  # install into .agents/skills/honua-sdk-js/
```

Both packages contain `llms.txt`, an index of their modules, elements and skills. It is generated from the code when a package is packed. A release brings the [copy in this repository](./llms.txt) up to date.

---

## Development

```bash
npm run build           # build @honua/sdk and @honua/ui
npm test                # run Vitest unit & skill compile-gate tests
npm run verify          # build, typecheck, biome check, tests, cycles, hygiene, bundles
```

Starter templates live in [`packages/create-honua-app`](./packages/create-honua-app/README.md).

## License

Licensed under the [Apache License 2.0](./LICENSE).
