---
name: interactive-gis-apps
description: Add story maps, live changes, alerts for zones, a React selection panel and feature editing to a @honua/ui app. Covers missed changes, edit outcomes and clean-up.
---

# Stories, live changes and editing with @honua/ui

## 1. Install, sign in and inspect

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

Create one client with `createHonua({ baseUrl, apiKey })`; in a web page prefer a `token` callback, because everyone can read a key in it. Read Layer numbers from `<server>/rest/services/<service>/FeatureServer?f=json`. `await client.layer(service, layerId).inspect()` gives the field names, and `capabilities.edit` says whether the Layer can be edited. A server can turn live changes off. The stream then closes with an error. Never guess a name.

## 2. Tell a story on a map

Replace every word in capitals. Each step moves the map and can set a filter, a style, a basemap and a highlighted feature. The story has its own Prev and Next buttons.

```html
<honua-exploration endpoint="HONUA_URL" source="SERVICE/LAYER_ID" layout="split" surface="editorial">
  <honua-story label="Story" mode="manual">
    <honua-story-step title="Everything" preset="categorical" field="CATEGORY_FIELD"><p>All rows.</p></honua-story-step>
    <honua-story-step title="High values" filter="NUMBER_FIELD>=NUMBER" preset="choropleth" field="NUMBER_FIELD" palette="ink-vermilion"><p>Only the high values.</p></honua-story-step>
  </honua-story>
  <honua-map basemap="paper" popup-title="{NAME_FIELD}" popup-fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-map>
  <honua-indicator stat="count" label="Rows in this step"></honua-indicator>
</honua-exploration>
```

## 3. Follow live changes and watch zones

With `snapshot: true` the stream sends every row first and then each change, so nothing falls in between. Use it for a Layer that fits in the page. `reset` means that changes were missed: read the rows again. The stream reconnects on its own and ends when `signal` aborts.

```ts
import type { HonuaSource, HonuaStream } from "@honua/sdk";
import { hasGeometry } from "@honua/sdk/geometry";
import { type QueryFeature, queryAll } from "@honua/sdk/query";
import type { ExplorationContext } from "@honua/ui";

export function followLayer(layer: HonuaSource, context: ExplorationContext, signal: AbortSignal): HonuaStream {
  const show = (rows: readonly QueryFeature[]) => context.setFeatures(rows, { sourceId: layer.id });
  const fail = (error: Error) => context.notify({ severity: "error", title: "Live changes stopped", detail: error.message });
  const stream = layer.stream({ snapshot: true, signal });
  stream.on("snapshot", ({ data }) => show(data.features));
  stream.on("reset", () => void queryAll(layer, {}, { signal }).then(({ features }) => show(features), fail));
  stream.on("delta", ({ data }) => (data.kind === "delete" ? context.deleteFeature(data.id) : context.upsertFeature(data.feature)));
  stream.on("state", ({ data }) => data.state === "closed" && data.error && fail(data.error));
  return stream;
}

/** Wait for the zones before you follow the Layer. A change that arrives earlier is not compared with them. */
export const loadZones = async (polygons: HonuaSource) => (await queryAll(polygons)).features.filter(hasGeometry);

/** The first position of a feature inside a zone counts as an entry. */
export function alertOnEntry(stream: HonuaStream, zones: Awaited<ReturnType<typeof loadZones>>, context: ExplorationContext, nameField: string): void {
  stream.onZoneEnter(zones, ({ data }) => {
    context.notify({ severity: "critical", title: `${data.feature.properties[nameField]} entered zone ${data.zoneId}` });
  });
}
```

## 4. Show the selected feature in React

```tsx
import { useSelection } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";

export function SelectedName({ context, nameField }: { context: ExplorationContext; nameField: string }) {
  const { feature, clear } = useSelection(context);
  if (!feature) return <p>Select a feature.</p>;
  return <button type="button" onClick={clear}>{String(feature.properties?.[nameField])}</button>;
}
```

## 5. Edit features

Put `<honua-editor></honua-editor>` inside `<honua-exploration>` (defined by `registerHonuaEditor()` from `@honua/ui/editor`, not `@honua/ui`). It edits the selected feature and sends only the changed fields.

```ts
import type { HonuaClient, HonuaSource } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { type HonuaEditorElement, registerHonuaEditor } from "@honua/ui/editor";

/** `client` opened `layer`. `user` is a stable ID of the signed-in user, never a token. */
export async function connectEditor(editor: HonuaEditorElement, layer: HonuaSource, client: HonuaClient, user: string) {
  if (!(await layer.inspect()).capabilities.edit) throw new Error(`${layer.id} is read-only`);
  registerHonuaEditor();
  editor.source = layer;
  editor.offlineQueue = createOfflineQueue(client, { user, storageKey: "my-app:edits" }); // later: queue.flush(layer)
}
```

`save()` resolves to `{ outcome, error }`: `saved`, `queued` (sent by the next `flush`), `unchanged`, `conflict` (when `readCurrent` finds concurrent edits; check `conflicts`), `failed` (call `reset()` to discard), or `unknown` when the reply was lost. After `unknown` save again; with `needsReconciliation` look for the record first, then call `cancelCreate()`. Never report `failed`, `conflict` or `unknown` as saved.

## 6. Before you finish

- Check it: read the row with `layer.query({ filter })` after a save, and after a snapshot compare the number of rows in the context with `await layer.count()`. For every row use `queryAll`.
- Abort the signal and `await client.dispose()` when the page closes. Show each `HonuaError` with its `kind` and `receipt`. Use `escapeHtml` in your own HTML (XSS).
