# Shared sample kit

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](../../docs/native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

The sample kit gives maintained examples one execution contract instead of a
different set of assumptions in every Vite app. Its manifest binds each pilot
to the exact Vite and TypeScript configs, Playwright test, responsive
viewports, required workflow selectors, and SDK entrypoints that its
verification must exercise.

The kit-managed pilots are `imagery-cog-quickstart`, `maplibre-quickstart`,
`migration-workbench`, `realtime-incident-dashboard`, and `service-explorer`.

## Run the pilots

From the repository root:

```bash
# Inspect the kit-managed samples without executing them.
npm run samples:list -- --kit

# Run typecheck, build, browser, accessibility, console, responsive, and
# deterministic fixture validation against SDK source.
npm run samples:run -- verify --kit --sdk-mode source

# Pack the SDK, extract it into an isolated bounded tree, and run the same
# pilots only against published package declarations and entrypoints.
npm run samples:run -- verify --kit --sdk-mode packed
```

Select one pilot for a shorter loop:

```bash
npm run samples:run -- typecheck --sample maplibre-quickstart
npm run samples:run -- build --sample service-explorer --sdk-mode packed
npm run samples:run -- verify --sample migration-workbench --sdk-mode source
npm run samples:run -- test --sample maplibre-quickstart
npm run samples:run -- dev --sample service-explorer
```

`--dry-run` emits the bounded command plan without starting a child process.
`--json` makes `list` machine-readable. The runner accepts only cataloged
samples, known actions, and reviewed command shapes; it never passes commands
through a shell.

## Kit contracts

- `vite.config.ts` resolves every declared `@honua/sdk-js` entrypoint from
  either source or an isolated packed SDK and rejects undeclared SDK imports.
- `tsconfig.source.json` is the common strict source-mode baseline. Packed
  typechecks use a generated config whose SDK paths are constrained to the
  extracted package declarations.
- `cleanup.ts` provides idempotent LIFO disposal, including resources
  registered while cleanup is already draining.
- `presentation.ts` and `presentation.css` provide consistent SDK-mode,
  evidence, degradation, error, and disposal UI with an accessible announcer.
- `manifest.v1.json` is the fail-closed binding consumed by the runner. Update
  it whenever a pilot's test identity, required workflow, viewport, browser
  engine matrix, canonical evidence project, or SDK imports change.
