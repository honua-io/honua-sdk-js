# Browser ESM Bundle (No Bundler)

Static-asset hosts can load `@honua/sdk` directly as a browser ES module without a build step in the host application.

## Build a self-contained browser ESM file

From the repository root after `npm run build`:

```bash
npx esbuild packages/sdk/dist/index.js \
  --bundle \
  --format=esm \
  --platform=browser \
  --minify \
  --splitting \
  --outdir=dist-browser \
  --external:maplibre-gl \
  --external:pmtiles \
  --external:hyparquet \
  --external:geotiff \
  --external:flatgeobuf \
  --external:proj4 \
  --external:@turf/turf
```

For a single file without code-splitting (suitable for vendored static assets), omit `--splitting` and pass `--outfile=honua-sdk.esm.js` (or keep `--splitting` and vendor the full `dist-browser/` directory so lazy chunks remain local).

## One-line MapLibre layer preview

```js
import { createHonua } from "./honua-sdk.esm.js";

const mounted = await createHonua().mount("#map", {
  styleUrl: "/api/v1/services/my-service/layers/0/style.json",
  bounds: [-156.7, 20.6, -156.0, 21.0],
  basemap: "daylight",
  transformRequest: (url) => ({ url, credentials: "same-origin" }),
  popup: {
    title: "{NAME}",
    descriptionTemplate: "Zone: {zone}",
    fieldInfos: [
      { fieldName: "name", label: "Parcel Name", visible: true },
      { fieldName: "internal_code", label: "Internal", visible: false },
    ],
  },
  maplibre: window.maplibregl,
});
```

### Popup options

- `popup: "auto"` renders every feature property as an escaped key/value table.
- `popup: { title?, fields?, fieldInfos?, descriptionTemplate? }` filters out `fieldInfos` entries with `visible: false`, displays `label` aliases, interpolates `{fieldName}` tokens case-insensitively, escapes all template text and values, and falls back to all feature attributes when neither `fieldInfos` nor `fields` is provided.
- `beforeMapCreate(maplibre)` runs after worker URL setup and before `new maplibre.Map(...)`, letting hosts prewarm workers or install fetch guards.
