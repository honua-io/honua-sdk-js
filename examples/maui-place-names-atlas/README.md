# Maui Nui Topographic Gazetteer

An editorial split-screen topographic gazetteer over the live public
`maui-place-names` dataset (2,328 official geographic place names across Maui,
Molokaʻi, Lānaʻi, and Kahoʻolawe), served from one Honua server over **OGC API
Features** and **GeoServices REST** with on-demand elevation lookups from
`maui-terrain/ImageServer`.

Unlike floating KPI dashboards, this app pairs a warm editorial monograph spine
(island chapters, natural-order *mauka-to-makai* landform taxonomy bars, and a
diacritic-smart Hawaiian search directory) with a full-bleed right topographic
map canvas and selected-landmark elevation card.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-place-names-atlas/`. Add
`?server=https://your-honua` to point the app at another Honua server that
publishes `maui-place-names`.

## What it demonstrates

- **Natural-order *mauka-to-makai* cross-filtering**: groups all 32 USGS
  landform classes into six elevation-ordered families (*Summits & Craters* down
  through *Islands & Channels* and *Civic & Settlements*) with direct clickable
  bar filters.
- **Diacritic-smart Hawaiian search**: normalizes *ʻokina* and *kahakō* macrons
  so typing `Haleakala` or `Iao` finds `Haleakalā` and `ʻĪao` instantaneously.
- **Live terrain elevation & nearest landmarks**: clicking any place queries
  `/rest/services/maui-terrain/ImageServer/identify` for live DEM elevation and
  ranks the three nearest named landmarks via `haversineDistanceMeters()` from
  `@honua/sdk/geometry`.
- **Live dual-protocol verification**: reads `/ogc/features/collections/6` and
  `/rest/services/maui-place-names/FeatureServer/6` in parallel with
  `AbortController` cancellation, collapsed Data Provenance popover, county-wide
  `createSourceAggregationProvider()` landform statistics, OGC 503 fallback to
  GeoServices REST, and dual-endpoint error recovery.

## Data attribution

Live public `maui-place-names` and `maui-terrain` layers served by
`demo.honua.io`.
