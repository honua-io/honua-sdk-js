import { describe, expect, it } from "vitest";

import {
  HONUA_WORKBENCH_ELEMENT_SOURCE_ID,
  type HonuaWorkbenchDocument,
  type HonuaWorkbenchPersistenceResult,
  createHonuaController,
  createHonuaWorkbench,
} from "../src/app-controller/index.js";
import type { RuntimeLayerSpecification } from "../src/runtime/index.js";
import { PARCEL_FILL, createRecordingAdapter } from "./helpers/workbench-adapter.js";

const POINT = { type: "Point", coordinates: [-157.86, 21.31] } as const;
const LABELS = { id: "parcel-labels", type: "symbol", source: "parcels" } as RuntimeLayerSpecification;

function makeWorkbench(saveDraft?: () => Promise<HonuaWorkbenchPersistenceResult>) {
  const adapter = createRecordingAdapter();
  const controller = createHonuaController({ adapter, sourceIds: ["parcels", HONUA_WORKBENCH_ELEMENT_SOURCE_ID] });
  const workbench = createHonuaWorkbench({ controller, ...(saveDraft ? { persistence: { saveDraft } } : {}) });
  return { adapter, controller, workbench };
}

describe("workbench draft style", () => {
  it("reopens layer deletions and render order, not only the layers that changed", () => {
    const author = makeWorkbench();
    author.controller.addLayer(LABELS);
    const saved = author.workbench.toDocument();
    expect(saved.style.layers.map((layer) => layer.id)).toEqual([PARCEL_FILL.id, LABELS.id]);

    const reader = makeWorkbench();
    reader.controller.addLayer({ id: "stale-layer", type: "line", source: "parcels" } as RuntimeLayerSpecification);
    reader.workbench.openDraft({
      ...saved,
      style: { ...saved.style, layers: [LABELS, PARCEL_FILL] },
    });
    expect(reader.controller.listLayers().map((layer) => layer.id)).toEqual([LABELS.id, PARCEL_FILL.id]);
  });

  it("refuses a draft with a malformed element before changing anything", () => {
    const { workbench } = makeWorkbench();
    const element = workbench.addElement({ geometry: POINT });
    const broken = { ...workbench.toDocument(), elements: [{ id: "x" }] } as unknown as HonuaWorkbenchDocument;
    expect(() => workbench.openDraft(broken)).toThrow(/well-formed/);
    expect(workbench.getElements().map((item) => item.id)).toEqual([element.id]);
  });
});

describe("workbench draft style replacement", () => {
  it("replaces a changed layer whole and removes sources the draft does not have", () => {
    const { controller, workbench } = makeWorkbench();
    controller.updateLayer(PARCEL_FILL.id, { filter: ["==", ["get", "zone"], "R1"] } as never);
    const draft = workbench.toDocument();
    controller.addSource("roads", { type: "geojson", data: { type: "FeatureCollection", features: [] } } as never);
    workbench.openDraft({ ...draft, style: { sources: draft.style.sources, layers: [PARCEL_FILL] } });
    expect(controller.getLayer(PARCEL_FILL.id)).not.toHaveProperty("filter");
    expect(Object.keys(controller.listSources())).toEqual(["parcels"]);
  });

  it("refuses a draft with a layer whose source the draft does not carry", () => {
    const { controller, workbench } = makeWorkbench();
    const draft = workbench.toDocument();
    const orphan = { id: "orphan", type: "line", source: "missing" } as RuntimeLayerSpecification;
    expect(() => workbench.openDraft({ ...draft, style: { ...draft.style, layers: [orphan] } })).toThrow(/well-formed/);
    expect(controller.listLayers().map((layer) => layer.id)).toEqual([PARCEL_FILL.id]);
  });

  it("refuses a draft with a malformed overlay entry before touching the style", () => {
    const { controller, workbench } = makeWorkbench();
    const draft = workbench.toDocument();
    const broken = {
      ...draft,
      controller: { ...draft.controller, overlays: [null] },
      style: { sources: {}, layers: [] },
    };
    expect(() => workbench.openDraft(broken as unknown as HonuaWorkbenchDocument)).toThrow(/well-formed/);
    expect(controller.listLayers().map((layer) => layer.id)).toEqual([PARCEL_FILL.id]);
  });

  it("refuses a draft whose controller snapshot is not a supported version before touching the style", () => {
    const { controller, workbench } = makeWorkbench();
    const draft = workbench.toDocument();
    const broken = { ...draft, controller: { ...draft.controller, version: 999 }, style: { sources: {}, layers: [] } };
    expect(() => workbench.openDraft(broken as unknown as HonuaWorkbenchDocument)).toThrow(/well-formed/);
    expect(controller.listLayers().map((layer) => layer.id)).toEqual([PARCEL_FILL.id]);
  });
});

describe("workbench save ordering", () => {
  it("ignores a save that resolves after another draft was opened", async () => {
    let resolveSave: (result: HonuaWorkbenchPersistenceResult) => void = () => undefined;
    const { workbench } = makeWorkbench(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        }),
    );
    const pending = workbench.saveDraft();
    await Promise.resolve();
    workbench.openDraft(workbench.toDocument(), { version: "9", concurrencyToken: "b" });
    resolveSave({ version: "1", concurrencyToken: "a" });
    expect(await pending).toMatchObject({ saved: false, conflict: false });
    expect(workbench.getVersion()).toEqual({ version: "9", concurrencyToken: "b" });
  });

  it("runs overlapping saves one after another, each against the version the last one stored", async () => {
    const bases: Array<string | undefined> = [];
    let version = 0;
    const { workbench } = makeWorkbench(async () => {
      version += 1;
      return { version: String(version), concurrencyToken: `etag-${version}` };
    });
    const first = workbench.saveDraft();
    const second = workbench.saveDraft();
    bases.push((await first).concurrencyToken, (await second).concurrencyToken);
    expect(bases).toEqual(["etag-1", "etag-2"]);
  });

  it("generates element ids that do not repeat across workbenches", () => {
    const one = makeWorkbench().workbench.addElement({ geometry: POINT });
    const two = makeWorkbench().workbench.addElement({ geometry: POINT });
    expect(one.id).not.toBe(two.id);
  });
});

describe("workbench drawings stay in step with the controller", () => {
  it("redraws its elements when the host clears the controller's overlays", () => {
    const { adapter, controller, workbench } = makeWorkbench();
    workbench.addElement({ geometry: POINT });
    controller.clearOverlays();
    expect(adapter.overlays.size).toBe(1);
  });

  it("drops the shared selection of its own elements on dispose", () => {
    const { controller, workbench } = makeWorkbench();
    const element = workbench.addElement({ geometry: POINT });
    workbench.selectElement(element.id);
    controller.selectFeature("parcels", 4, { replace: false });
    workbench.dispose();
    expect(controller.getSelection()).toEqual([{ sourceId: "parcels", id: 4 }]);
  });

  it("announces registrations and lets an old unregister leave a replacement in place", () => {
    const { workbench } = makeWorkbench();
    let changes = 0;
    workbench.subscribe(() => {
      changes += 1;
    });
    const removeFirst = workbench.registerTool({ id: "point", label: "Point", kind: "draw-point" });
    workbench.registerTool({ id: "point", label: "Point again", kind: "draw-point" });
    removeFirst();
    expect(changes).toBe(2);
    expect(workbench.listTools().map((tool) => tool.label)).toEqual(["Point again"]);
  });
});
