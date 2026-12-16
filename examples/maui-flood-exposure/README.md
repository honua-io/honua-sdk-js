# Maui flood exposure

A full-screen flood exposure dashboard over live FEMA flood hazard zones for Maui,
read from one Honua server through two open interfaces: OGC API Features and
GeoServices REST. Each query's execution receipt shows how long it took in the
viewer's browser.

The app was written by an AI coding agent from one prompt, using the bundled
`build-a-dashboard` and `connect-data` skills (`npx honua-skills list`):

> Build a full-screen flood exposure dashboard for Maui from the maui-flood-hazard
> layer on demo.honua.io. Color zones by risk, show high-risk acres and zones in
> view, a chart by risk, and export.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-flood-exposure/`. Add `?server=https://your-honua`
to point the same app at another Honua server that publishes `maui-flood-hazard`.

## What it shows

- `createHonua().open()` reading the same layer over OGC API Features and
  GeoServices REST, paging 1,000 features at a time.
- One `<honua-exploration>` with a map, search, export, indicators, charts and a
  legend that cross-filter each other and follow the map extent, with no map
  event wiring.
- Risk classes derived from the FEMA zone code: zones starting with A or V are
  high risk; X, B and C are moderate or low; anything else is other or
  undetermined. Acres come from `geodesicAreaSqMeters`.
