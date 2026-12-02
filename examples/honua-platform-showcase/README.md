# Honua Platform Showcase

Signature full-bleed `100dvh` geospatial application uniting core Honua JS SDK capabilities on Oʻahu coastal operations:

- Simulated **gRPC-Web vs REST JSON** transport benchmark comparison toggle (reference latency/payload metrics).
- **OGC `/h3` Hex Aggregation** paired with `<honua-indicator>`, `<honua-chart>`, `<honua-legend>`, and `<honua-feature-table>`.
- **Wave 2.5 capabilities**: zero-dependency Geo-CSV parsing (`readCsvFeatures` from `@honua/sdk-js/cloud-native`), Branch Versioning (`VersionManagementClient` backed by an in-memory fixture responder), and `StaticMapClient.buildUrl()`.
- Full Honua Web Component dogfooding: `<honua-time-slider>`, `<honua-search>`, `<honua-basemap-control>`, `<honua-layer-list>`, `<honua-print-export>`, `<honua-zoom>`, `<honua-home>`, `<honua-scale-bar>`, and `<honua-map-status>`.

## Run locally

```bash
npm run demo:platform-showcase
```
