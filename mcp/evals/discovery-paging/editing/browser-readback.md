# Field map browser readback

Run the checker from a checkout with its locked MapLibre GL JS 6.x, Playwright and Chromium available. Keep the viewer, inputs and output under a private directory. Each invocation requires a new output directory. Set `TMPDIR` to a private scratch directory for Chromium's temporary profile. Set `NODE_PATH` to the checkout's `node_modules` if the checker lives outside the checkout. An available local Chromium executable can be specified with `PLAYWRIGHT_CHROMIUM_EXECUTABLE`.

```sh
node browser-readback.cjs "$viewer_dir" "$seed" "$registration" \
  "$base_snapshot" "$membership_snapshot" "$attribute_snapshot" "$new_output_dir"
```

The synthetic fixture seed is an array of ID and note pairs. The registration contains two ordered lists of replacements in `edits` and `second`. The first moves a point into the visits layer and a different point out of it. The second changes the note of an excluded point. Each snapshot contains `map.mapSpec` and `map.initialView.bbox`. The checker derives the selected feature from the registered state transition and its position from the deterministic point formula in the discovery-paging fixture.

## Private viewer contract

Supply `visit-recipient.html` and `visit-interaction.mjs` in the viewer directory. The checker serves only those two files, the case-specific `/snapshot.json`, and MapLibre's required module, worker, shared module and stylesheet under `/lib/`. The HTML should instantiate a MapLibre map from the provided style and bounds, expose it as `window.recipientMap` when idle, and set `document.body.dataset.mapError = "true"` on a MapLibre error.

The page should include a visible `#detail` with initial text `Select a visit` and call the named export `bindVisitDetails(map, detail)` from `/visit-interaction.mjs`. That module supplies the recipient's interaction. A click or tap on a rendered visit should display a JSON object with `id` and `note` in the detail output. Resolve the note using the rendered feature's ID and the original GeoJSON properties so empty strings and explicit nulls remain distinguishable. An empty hit can display any plain-text no-selection message. The checker serves an empty interaction module for the missing-handler control.

## Evidence and controls

Each profile uses a new Chromium browser context for each case. The desktop profile is 1280 × 720 with mouse input. The mobile profile is 390 × 844 with touch input and device scale factor 2. Screenshots use CSS pixels. A symbol passes the paint check when at least 18 of the central 25 pixels match the registered visit blue within 12 levels per RGB channel. The checker sends a mouse click or touchscreen tap, observes a trusted pointer event of the expected type, then reads the visible detail. A separate lookup in the browser-loaded GeoJSON checks the registered second edit.

The six positive cases cover all three snapshots on both profiles. Four controls run on each profile. Opacity zero should retain hit testing and fail paint. An empty interaction module should retain paint and leave the visible detail unchanged. A stale membership snapshot should miss the expected new visit. A stale attribute-only snapshot should paint and select the visit while the source-note check fails.

The checker exits zero only when every case matches its expected result and the browser observes zero page errors and external requests. It writes a content-free `aggregate.json` and private screenshots. Only the aggregate is suitable for evidence in source control. The test exercises portable MapLibre rendering and the supplied viewer's interaction in Chromium with software WebGL. The mobile results use emulation. Native project persistence, product UI integration, physical-device behavior and assessed trial success require independent evidence.
