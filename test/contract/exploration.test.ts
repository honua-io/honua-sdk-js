/**
 * `ExplorationContext` reducer + linked-view + coalescing semantics.
 *
 * The reducer tests are pure; the context tests rely on `await
 * Promise.resolve()` to flush microtasks (the implementation uses
 * `queueMicrotask`).
 */

import { describe, expect, it } from "vitest";

import { HonuaExplorationContextError } from "../../src/core/errors.js";
import { envelope } from "../../src/core/spatial-filter.js";
import {
  type ChangeEvent,
  EMPTY_STATE,
  type ExplorationIntent,
  type ExplorationState,
  type ExplorationViewChangeEvent,
  LINKED_VIEW_PRESETS,
  SLICES,
  createExplorationContext,
  featureSelectionKey,
  propagationFor,
  reduce,
  sourceFeatureSelectionTarget,
} from "../../src/exploration/index.js";

async function flush(): Promise<void> {
  // Drain microtask queue twice — `queueMicrotask` schedules into the same
  // queue as `Promise.resolve().then`, so two drains catch listeners that
  // dispatch in response to a change.
  await Promise.resolve();
  await Promise.resolve();
}

describe("exploration / reduce", () => {
  it("set-filter adds a new clause and only changes the filters slice", () => {
    const next = reduce(EMPTY_STATE, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    expect(next.changedSlices).toEqual(new Set(["filters"]));
    expect(next.state.filters.state.value).toBe("CA");
  });

  it("set-filter is a no-op when the same clause is dispatched twice", () => {
    const first = reduce(EMPTY_STATE, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    const second = reduce(first.state, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    expect(second.changedSlices.size).toBe(0);
    expect(second.state).toBe(first.state);
  });

  it("clear-filter removes the named clause", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    const cleared = reduce(seeded.state, { kind: "clear-filter", id: "state" });
    expect(cleared.state.filters).toEqual({});
    expect(cleared.changedSlices).toEqual(new Set(["filters"]));
  });

  it("select is additive by default and replace=true wipes the prior selection", () => {
    const additive = reduce(EMPTY_STATE, { kind: "select", ids: [1, 2] });
    expect(additive.state.selection).toEqual([1, 2]);
    const more = reduce(additive.state, { kind: "select", ids: [2, 3] });
    expect(more.state.selection).toEqual([1, 2, 3]);
    const replaced = reduce(more.state, { kind: "select", ids: [99], replace: true });
    expect(replaced.state.selection).toEqual([99]);
  });

  it("select distinguishes source-qualified targets that share the same feature id", () => {
    const sourceA = sourceFeatureSelectionTarget("source-a", 101);
    const sourceADuplicate = sourceFeatureSelectionTarget("source-a", 101);
    const sourceB = sourceFeatureSelectionTarget("source-b", 101);

    const selectedA = reduce(EMPTY_STATE, { kind: "select", ids: [sourceA] });
    const selectedADuplicate = reduce(selectedA.state, { kind: "select", ids: [sourceADuplicate] });
    expect(selectedADuplicate.changedSlices.size).toBe(0);
    expect(selectedADuplicate.state.selection).toEqual([sourceA]);

    const selectedB = reduce(selectedA.state, { kind: "select", ids: [sourceB] });
    expect(selectedB.state.selection).toEqual([sourceA, sourceB]);
    expect(featureSelectionKey(sourceA)).not.toBe(featureSelectionKey(sourceB));
  });

  it("deselect removes only the matching source-qualified target", () => {
    const sourceA = sourceFeatureSelectionTarget("source-a", 101);
    const sourceB = sourceFeatureSelectionTarget("source-b", 101);
    const seeded = reduce(EMPTY_STATE, { kind: "select", ids: [sourceA, sourceB] });
    const deselected = reduce(seeded.state, {
      kind: "deselect",
      ids: [sourceFeatureSelectionTarget("source-a", 101)],
    });

    expect(deselected.state.selection).toEqual([sourceB]);
    expect(deselected.changedSlices).toEqual(new Set(["selection"]));
  });

  it("source-qualified selection keeps raw id type and source layer distinct", () => {
    const numeric = sourceFeatureSelectionTarget("tiles", 101, { sourceLayer: "parcels" });
    const stringy = sourceFeatureSelectionTarget("tiles", "101", { sourceLayer: "parcels" });
    const buildings = sourceFeatureSelectionTarget("tiles", 101, { sourceLayer: "buildings" });
    const selected = reduce(EMPTY_STATE, { kind: "select", ids: [numeric, stringy, buildings] });

    expect(selected.state.selection).toEqual([numeric, stringy, buildings]);
    expect(new Set(selected.state.selection.map((target) => featureSelectionKey(target))).size).toBe(3);
  });

  it("deselect without ids clears the selection", () => {
    const seeded = reduce(EMPTY_STATE, { kind: "select", ids: [1, 2, 3] });
    const wiped = reduce(seeded.state, { kind: "deselect" });
    expect(wiped.state.selection).toEqual([]);
  });

  it("set-spatial-filter treats structurally equal filters as a no-op", () => {
    const a = reduce(EMPTY_STATE, {
      kind: "set-spatial-filter",
      spatialFilter: envelope(-118, 33, -117, 34),
    });
    const b = reduce(a.state, {
      kind: "set-spatial-filter",
      spatialFilter: envelope(-118, 33, -117, 34),
    });
    expect(b.changedSlices.size).toBe(0);
    expect(b.state).toBe(a.state);
  });

  it("snapshot-restore with a structurally equal filter map does not flag filters as changed", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    // Deep-clone the filter map the way `context.restore()` does, so the
    // reference differs but the content is identical.
    const clonedFilters = {
      state: { ...seeded.state.filters.state },
    };
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: {
        version: 1,
        state: { ...seeded.state, filters: clonedFilters },
      },
    });
    expect(restored.changedSlices.has("filters")).toBe(false);
    expect(restored.changedSlices.size).toBe(0);
  });

  it("snapshot-restore flags filters when a clause value differs", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: {
        version: 1,
        state: {
          ...seeded.state,
          filters: { state: { field: "STATE", operator: "=", value: "NY" } },
        },
      },
    });
    expect(restored.changedSlices.has("filters")).toBe(true);
  });

  it("snapshot-restore with a structurally equal spatial filter does not flag spatialFilter as changed", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-spatial-filter",
      spatialFilter: envelope(-118, 33, -117, 34),
    });
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: {
        version: 1,
        state: { ...seeded.state, spatialFilter: envelope(-118, 33, -117, 34) },
      },
    });
    expect(restored.changedSlices.has("spatialFilter")).toBe(false);
    expect(restored.changedSlices.size).toBe(0);
  });

  it("set-aggregation treats structurally equal specs as a no-op", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-aggregation",
      aggregation: {
        groupBy: ["STATE"],
        metrics: [{ fn: "sum", field: "ACRES", alias: "SUM_ACRES" }],
      },
    });
    const again = reduce(seeded.state, {
      kind: "set-aggregation",
      aggregation: {
        groupBy: ["STATE"],
        metrics: [{ fn: "sum", field: "ACRES", alias: "SUM_ACRES" }],
      },
    });
    expect(again.changedSlices.size).toBe(0);
    expect(again.state).toBe(seeded.state);
  });

  it("snapshot-restore with a structurally equal aggregation does not flag aggregation as changed", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "set-aggregation",
      aggregation: {
        groupBy: ["STATE"],
        metrics: [{ fn: "sum", field: "ACRES" }],
      },
    });
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: {
        version: 1,
        state: {
          ...seeded.state,
          aggregation: { groupBy: ["STATE"], metrics: [{ fn: "sum", field: "ACRES" }] },
        },
      },
    });
    expect(restored.changedSlices.has("aggregation")).toBe(false);
    expect(restored.changedSlices.size).toBe(0);
  });

  it("set-extent treats structurally equal extents as a no-op", () => {
    const a = reduce(EMPTY_STATE, {
      kind: "set-extent",
      extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 },
    });
    const b = reduce(a.state, {
      kind: "set-extent",
      extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 },
    });
    expect(b.changedSlices.size).toBe(0);
  });

  it("snapshot-restore reports every slice that actually moved", () => {
    const seeded = reduce(EMPTY_STATE, { kind: "select", ids: [1] });
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: { version: 1, state: { ...EMPTY_STATE, sort: [{ field: "ACRES", direction: "desc" }] } },
    });
    expect(restored.changedSlices.has("selection")).toBe(true);
    expect(restored.changedSlices.has("sort")).toBe(true);
  });

  it("snapshot-restore treats structurally equal source-qualified selections as unchanged", () => {
    const seeded = reduce(EMPTY_STATE, {
      kind: "select",
      ids: [sourceFeatureSelectionTarget("source-a", 101)],
    });
    const restored = reduce(seeded.state, {
      kind: "snapshot-restore",
      snapshot: {
        version: 1,
        state: {
          ...seeded.state,
          selection: [sourceFeatureSelectionTarget("source-a", 101)],
        },
      },
    });

    expect(restored.changedSlices.has("selection")).toBe(false);
    expect(restored.changedSlices.size).toBe(0);
  });
});

describe("exploration / LINKED_VIEW_PRESETS", () => {
  it("globalLinked propagates every slice from every role", () => {
    const slices = propagationFor("globalLinked", "map");
    expect(slices.has("filters")).toBe(true);
    expect(slices.has("sort")).toBe(true);
    expect(slices.has("preset")).toBe(true);
  });

  it("mapDriven only propagates map-origin extent / spatialFilter / selection / filters", () => {
    expect([...propagationFor("mapDriven", "map")].sort()).toEqual(
      ["extent", "filters", "selection", "spatialFilter"].sort(),
    );
    expect(propagationFor("mapDriven", "grid").size).toBe(0);
    expect([...propagationFor("mapDriven", "filter")].sort()).toEqual(["filters", "spatialFilter"].sort());
  });

  it("chartDriven propagates chart grouping / aggregation / filters / selection", () => {
    expect([...propagationFor("chartDriven", "chart")].sort()).toEqual(
      ["aggregation", "filters", "grouping", "selection"].sort(),
    );
    expect([...propagationFor("chartDriven", "filter")].sort()).toEqual(["filters"]);
  });

  it("decoupled propagates nothing", () => {
    for (const role of ["map", "grid", "chart", "filter", "detail", "form", "custom"] as const) {
      expect(propagationFor("decoupled", role).size).toBe(0);
    }
  });

  it("declares a rule for every ViewRole on every preset", () => {
    for (const name of Object.keys(LINKED_VIEW_PRESETS) as Array<keyof typeof LINKED_VIEW_PRESETS>) {
      const policy = LINKED_VIEW_PRESETS[name];
      const roles = new Set(policy.rules.map((r) => r.role));
      expect(roles).toEqual(new Set(["map", "grid", "chart", "filter", "detail", "form", "custom"]));
    }
  });
});

describe("exploration / createExplorationContext", () => {
  it("reflects state mutations synchronously and notifies listeners on a microtask", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const events: ChangeEvent[] = [];
    ctx.subscribe("filters", (e) => events.push(e));

    ctx.dispatch({
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    expect(ctx.state.filters.state).toBeDefined();
    expect(events.length).toBe(0);

    await flush();
    expect(events.length).toBe(1);
    expect(events[0].changedSlices.has("filters")).toBe(true);

    ctx.dispose();
  });

  it("coalesces a burst of intents into a single event per slice", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const filterEvents: ChangeEvent[] = [];
    const sortEvents: ChangeEvent[] = [];
    const allEvents: ChangeEvent[] = [];
    ctx.subscribe("filters", (e) => filterEvents.push(e));
    ctx.subscribe("sort", (e) => sortEvents.push(e));
    ctx.subscribe("all", (e) => allEvents.push(e));

    ctx.dispatch({ kind: "set-filter", id: "a", clause: { field: "A", operator: "=", value: 1 } });
    ctx.dispatch({ kind: "set-filter", id: "b", clause: { field: "B", operator: "=", value: 2 } });
    ctx.dispatch({ kind: "set-sort", sort: [{ field: "A", direction: "asc" }] });

    await flush();

    expect(filterEvents.length).toBe(1);
    expect(sortEvents.length).toBe(1);
    expect(allEvents.length).toBe(1);
    expect(allEvents[0].changedSlices).toEqual(new Set(["filters", "sort"]));
    ctx.dispose();
  });

  it('subscribe("all") still fires when the policy blocks slice-specific wakeups', async () => {
    const ctx = createExplorationContext({
      datasetId: "d",
      sourceIds: ["s"],
      preset: "mapDriven",
    });
    ctx.bind({ id: "grid", role: "grid" });

    const sortEvents: ChangeEvent[] = [];
    const allEvents: ChangeEvent[] = [];
    ctx.subscribe("sort", (e) => sortEvents.push(e));
    ctx.subscribe("all", (e) => allEvents.push(e));

    // Grid sort does not propagate under mapDriven → slice listener is silent,
    // but "all" fires because central state still moved.
    ctx.dispatch({ kind: "set-sort", sort: [{ field: "A" }], viewId: "grid" });
    await flush();

    expect(sortEvents.length).toBe(0);
    expect(allEvents.length).toBe(1);
    expect(allEvents[0].changedSlices.has("sort")).toBe(true);
    expect(ctx.state.sort).toHaveLength(1);

    ctx.dispose();
  });

  it("respects the linked-view policy when filtering listener wakeups", async () => {
    const ctx = createExplorationContext({
      datasetId: "d",
      sourceIds: ["s"],
      preset: "mapDriven",
    });
    ctx.bind({ id: "map", role: "map" });
    ctx.bind({ id: "grid", role: "grid" });

    const sortEvents: ChangeEvent[] = [];
    ctx.subscribe("sort", (e) => sortEvents.push(e));
    const extentEvents: ChangeEvent[] = [];
    ctx.subscribe("extent", (e) => extentEvents.push(e));

    // Grid cannot propagate sort under mapDriven → listener is not woken
    // even though state is updated centrally.
    ctx.dispatch({ kind: "set-sort", sort: [{ field: "A" }], viewId: "grid" });
    // Map propagates extent → listener is woken.
    ctx.dispatch({ kind: "set-extent", extent: { xmin: 0, ymin: 0, xmax: 1, ymax: 1 }, viewId: "map" });
    await flush();

    expect(sortEvents.length).toBe(0);
    expect(extentEvents.length).toBe(1);
    // Central state still moved.
    expect(ctx.state.sort).toHaveLength(1);
    expect(ctx.state.extent).toBeDefined();

    ctx.dispose();
  });

  it("connectView injects the origin viewId and suppresses self-origin callbacks by default", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const map = ctx.connectView({ id: "map", role: "map" });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const mapEvents: ExplorationViewChangeEvent[] = [];
    const gridEvents: ExplorationViewChangeEvent[] = [];
    map.subscribe("extent", (event) => mapEvents.push(event));
    grid.subscribe("extent", (event) => gridEvents.push(event));

    map.setExtent({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    await flush();

    expect(mapEvents.length).toBe(0);
    expect(gridEvents.length).toBe(1);
    expect(gridEvents[0].origin?.viewId).toBe("map");
    expect(gridEvents[0].selfOrigin).toBe(false);
    expect(gridEvents[0].view.id).toBe("grid");
    expect(ctx.state.extent).toEqual({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    ctx.dispose();
  });

  it("connectView can include self-origin callbacks when a component needs local echo", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const events: ExplorationViewChangeEvent[] = [];
    grid.subscribe("sort", (event) => events.push(event), { includeSelf: true });

    grid.setSort([{ field: "A", direction: "asc" }]);
    await flush();

    expect(events.length).toBe(1);
    expect(events[0].selfOrigin).toBe(true);
    expect(events[0].origin?.viewId).toBe("grid");
    ctx.dispose();
  });

  it("connectView keeps policy filtering for peer subscriptions", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"], preset: "mapDriven" });
    const map = ctx.connectView({ id: "map", role: "map" });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const sortEvents: ExplorationViewChangeEvent[] = [];
    const extentEvents: ExplorationViewChangeEvent[] = [];
    map.subscribe("sort", (event) => sortEvents.push(event));
    grid.subscribe("extent", (event) => extentEvents.push(event));

    grid.setSort([{ field: "A" }]);
    map.setExtent({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    await flush();

    expect(sortEvents.length).toBe(0);
    expect(extentEvents.length).toBe(1);
    expect(ctx.state.sort).toEqual([{ field: "A" }]);
    expect(ctx.state.extent).toEqual({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    ctx.dispose();
  });

  it("connectView can subscribe to multiple slices with one coalesced callback", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const map = ctx.connectView({ id: "map", role: "map" });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const events: ExplorationViewChangeEvent[] = [];
    grid.subscribe(["extent", "selection"], (event) => events.push(event));

    map.setExtent({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    map.select([1, 2], { replace: true });
    await flush();

    expect(events.length).toBe(1);
    expect(events[0].changedSlices).toEqual(new Set(["extent", "selection"]));
    expect(events[0].origin?.viewId).toBe("map");
    ctx.dispose();
  });

  it("connectView propagates source-qualified selection targets to peers", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["source-a", "source-b"] });
    const map = ctx.connectView({ id: "map", role: "map" });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const events: ExplorationViewChangeEvent[] = [];
    grid.subscribe("selection", (event) => events.push(event));

    const target = sourceFeatureSelectionTarget("source-a", 101);
    map.select([target], { replace: true });
    await flush();

    expect(events.length).toBe(1);
    expect(events[0].origin?.viewId).toBe("map");
    expect(events[0].changedSlices).toEqual(new Set(["selection"]));
    expect(events[0].state.selection).toEqual([target]);
    ctx.dispose();
  });

  it("connectView unbind disposes owned subscriptions and rejects later view dispatch", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    const map = ctx.connectView({ id: "map", role: "map" });
    const grid = ctx.connectView({ id: "grid", role: "grid" });
    const events: ExplorationViewChangeEvent[] = [];
    grid.subscribe("extent", (event) => events.push(event));

    grid.unbind();
    map.setExtent({ xmin: 0, ymin: 0, xmax: 1, ymax: 1 });
    await flush();

    expect(events.length).toBe(0);
    expect(() => grid.setSort([{ field: "A" }])).toThrow(HonuaExplorationContextError);
    ctx.dispose();
  });

  it("snapshot / restore round-trips state", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    ctx.dispatch({
      kind: "set-filter",
      id: "state",
      clause: { field: "STATE", operator: "=", value: "CA" },
    });
    await flush();
    const snap = ctx.snapshot();

    ctx.dispatch({ kind: "clear-filter", id: "state" });
    await flush();
    expect(ctx.state.filters).toEqual({});

    ctx.restore(snap);
    await flush();
    expect(ctx.state.filters.state.value).toBe("CA");
    ctx.dispose();
  });

  it("snapshot() returns an isolated copy — caller mutations do not leak into live state", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    ctx.dispatch({ kind: "select", ids: [1, 2, 3] });
    await flush();

    const snap = ctx.snapshot();
    // The snapshot's state is a detached value object; mutate a nested
    // array as if the caller tried to mutate the record locally.
    (snap.state.selection as Array<number>).push(999);
    (snap.state.filters as Record<string, unknown>).rogue = { field: "X", operator: "=" };

    expect(ctx.state.selection).toEqual([1, 2, 3]);
    expect(ctx.state.filters).toEqual({});
    ctx.dispose();
  });

  it("restore() detaches the supplied snapshot so later mutations do not reach into live state", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    ctx.dispatch({ kind: "select", ids: [10] });
    await flush();

    const snap = ctx.snapshot();
    ctx.dispatch({ kind: "deselect" });
    await flush();
    expect(ctx.state.selection).toEqual([]);

    ctx.restore(snap);
    await flush();
    expect(ctx.state.selection).toEqual([10]);

    // Mutate the caller-held snapshot after restore() returned — the live
    // state must not alias it and must therefore stay at [10].
    (snap.state.selection as Array<number>).push(42);
    expect(ctx.state.selection).toEqual([10]);
    ctx.dispose();
  });

  it("snapshot / restore isolates source-qualified selection target objects", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["source-a"] });
    ctx.dispatch({
      kind: "select",
      ids: [sourceFeatureSelectionTarget("source-a", 101)],
      replace: true,
    });
    await flush();

    const snap = ctx.snapshot();
    const target = snap.state.selection[0];
    if (typeof target === "object") {
      (target as { sourceId: string }).sourceId = "mutated";
    }

    expect(ctx.state.selection).toEqual([sourceFeatureSelectionTarget("source-a", 101)]);

    ctx.dispatch({ kind: "deselect" });
    await flush();
    ctx.restore({
      version: 1,
      state: {
        ...snap.state,
        selection: [sourceFeatureSelectionTarget("source-a", 101)],
      },
    });
    await flush();
    (snap.state.selection as Array<unknown>).push(sourceFeatureSelectionTarget("source-b", 101));

    expect(ctx.state.selection).toEqual([sourceFeatureSelectionTarget("source-a", 101)]);
    ctx.dispose();
  });

  it("apply-preset rotates the active linked-view policy", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    expect(ctx.policy.preset).toBe("globalLinked");
    ctx.dispatch({ kind: "apply-preset", preset: "decoupled" });
    await flush();
    expect(ctx.policy.preset).toBe("decoupled");
    ctx.dispose();
  });

  it("initialState.preset seeds both state.preset and the active policy", () => {
    // Without `options.preset`, the seeded `initialState.preset` must drive
    // the initial linked-view policy too — otherwise a decoupled seed would
    // silently run with globalLinked propagation until the next preset
    // dispatch.
    const ctx = createExplorationContext({
      datasetId: "d",
      sourceIds: ["s"],
      initialState: { preset: "decoupled" },
    });
    expect(ctx.state.preset).toBe("decoupled");
    expect(ctx.policy.preset).toBe("decoupled");
    ctx.dispose();
  });

  it("explicit options.preset overrides initialState.preset for both state and policy", () => {
    const ctx = createExplorationContext({
      datasetId: "d",
      sourceIds: ["s"],
      preset: "mapDriven",
      initialState: { preset: "decoupled" },
    });
    expect(ctx.state.preset).toBe("mapDriven");
    expect(ctx.policy.preset).toBe("mapDriven");
    ctx.dispose();
  });

  it("fresh contexts do not share nested-state references with EMPTY_STATE or each other", () => {
    const a = createExplorationContext({ datasetId: "a", sourceIds: ["s"] });
    const b = createExplorationContext({ datasetId: "b", sourceIds: ["s"] });
    // Each context must own its nested collections; mutating one cannot leak
    // into EMPTY_STATE or a peer context.
    expect(a.state.selection).not.toBe(EMPTY_STATE.selection);
    expect(a.state.selection).not.toBe(b.state.selection);
    expect(a.state.filters).not.toBe(EMPTY_STATE.filters);
    expect(a.state.filters).not.toBe(b.state.filters);
    (a.state.selection as Array<number>).push(99);
    expect(b.state.selection).toEqual([]);
    expect(EMPTY_STATE.selection).toEqual([]);
    a.dispose();
    b.dispose();
  });

  it("caller-held initialState is detached — post-construction mutation does not reach live state", () => {
    const seed = { selection: [1, 2], visibleFields: ["A", "B"] };
    const ctx = createExplorationContext({
      datasetId: "d",
      sourceIds: ["s"],
      initialState: seed,
    });
    seed.selection.push(999);
    seed.visibleFields.push("ROGUE");
    expect(ctx.state.selection).toEqual([1, 2]);
    expect(ctx.state.visibleFields).toEqual(["A", "B"]);
    ctx.dispose();
  });

  it("rejects bind / dispatch / restore after dispose with HonuaExplorationContextError", () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    ctx.dispose();
    expect(() => ctx.dispatch({ kind: "deselect" })).toThrow(HonuaExplorationContextError);
    expect(() => ctx.bind({ id: "v", role: "map" })).toThrow(HonuaExplorationContextError);
  });

  it("rejects duplicate view bindings", () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    ctx.bind({ id: "v", role: "map" });
    expect(() => ctx.bind({ id: "v", role: "grid" })).toThrow(HonuaExplorationContextError);
    ctx.dispose();
  });

  it("rejects snapshots whose version is unsupported", () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"] });
    expect(() => ctx.restore({ version: 99 as unknown as 1, state: EMPTY_STATE } as never)).toThrow(
      HonuaExplorationContextError,
    );
    ctx.dispose();
  });
});

describe("exploration / SLICES", () => {
  it("includes 'all' plus every state field", () => {
    expect(SLICES[0]).toBe("all");
    const stateKeys: Array<keyof ExplorationState> = [
      "filters",
      "spatialFilter",
      "extent",
      "selection",
      "sort",
      "page",
      "visibleFields",
      "grouping",
      "aggregation",
      "preset",
      "tourStop",
    ];
    for (const key of stateKeys) expect(SLICES).toContain(key);
  });
});

describe("exploration / dispatch ignores unknown viewIds", () => {
  it("falls back to external propagation when viewId is unknown", async () => {
    const ctx = createExplorationContext({ datasetId: "d", sourceIds: ["s"], preset: "decoupled" });
    const events: ChangeEvent[] = [];
    ctx.subscribe("sort", (e) => events.push(e));
    // viewId references no binding → external intent → propagates everywhere
    // (decoupled only kicks in for *bound* views).
    const intent: ExplorationIntent = { kind: "set-sort", sort: [{ field: "A" }], viewId: "ghost" };
    ctx.dispatch(intent);
    await flush();
    expect(events.length).toBe(1);
    ctx.dispose();
  });
});
