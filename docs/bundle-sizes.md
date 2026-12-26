# Bundle sizes

Per-entrypoint gzip budgets for `@honua/sdk` and `@honua/ui` are enforced in CI by
`npm run verify:bundles` (see [`scripts/measure-bundles.mjs`](../scripts/measure-bundles.mjs)).
Measurements bundle with `esbuild --bundle --minify --splitting --format=esm --platform=browser`
while keeping optional runtime peers (`maplibre-gl`, `pmtiles`, `hyparquet`, `geotiff`,
`flatgeobuf`, `proj4`, `react`, `react-dom`, `@turf/turf`, `@deck.gl/*`) external.

| Target | Gzip budget |
| --- | ---: |
| `@honua/sdk` (root) | `<= 25 KB gz` |
| `@honua/ui` (root) | `<= 51 KB gz` |
| `@honua/sdk` + `@honua/ui` (combined own code) | `<= 97.6 KB gz` |
| `@honua/ui/editor` (opt-in subpath) | `<= 15 KB gz` |

Run `npm run build && npm run verify:bundles` locally to print the current minified and
gzipped sizes (including any async chunks) and verify they stay within budget.
