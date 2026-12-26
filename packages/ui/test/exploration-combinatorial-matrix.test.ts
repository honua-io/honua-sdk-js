// @vitest-environment jsdom

import { createHonua } from "@honua/sdk";
import type { HonuaSource, SourceCapabilities } from "@honua/sdk";
import {
  type HonuaBaseElement,
  type HonuaExplorationElement,
  type HonuaIndicatorElement,
  defineHonuaElements,
} from "@honua/ui";
import type { Feature } from "geojson";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const CONTROLS = [
  "map",
  "indicator",
  "chart",
  "feature-table",
  "feature-inspection",
  "filter-builder",
  "layer-list",
  "legend",
  "search",
  "export",
] as const;

type ControlKind = (typeof CONTROLS)[number];
type MountOrder = "before-data" | "after-data" | "interleaved" | "reversed";
type CapabilityProfileId = "full-stack" | "ogc-readonly" | "cloud-native-static" | "auth-rls-scoped";

interface MatrixScenario {
  readonly id: string;
  readonly controls: readonly ControlKind[];
  readonly mountOrder: MountOrder;
  readonly profile: CapabilityProfileId;
}

interface ProfileSpec {
  readonly capabilities: SourceCapabilities;
  readonly rows: readonly Feature[];
}

const MOUNT_ORDERS: readonly MountOrder[] = ["before-data", "after-data", "interleaved", "reversed"];
const PROFILES: readonly CapabilityProfileId[] = [
  "full-stack",
  "ogc-readonly",
  "cloud-native-static",
  "auth-rls-scoped",
];

function square(x: number, y: number): Feature["geometry"] {
  return {
    type: "Polygon",
    coordinates: [
      [
        [x, y],
        [x + 0.02, y],
        [x + 0.02, y + 0.02],
        [x, y + 0.02],
        [x, y],
      ],
    ],
  };
}

const ALL_PARCELS: readonly Feature[] = [
  {
    type: "Feature",
    id: 101,
    geometry: square(-156.5, 20.8),
    properties: { OBJECTID: 101, tmk: "2-1-001", zone: "R-1", acres: 3.5, tenant: "maui" },
  },
  {
    type: "Feature",
    id: 102,
    geometry: square(-156.45, 20.8),
    properties: { OBJECTID: 102, tmk: "2-1-002", zone: "R-1", acres: 1.2, tenant: "maui" },
  },
  {
    type: "Feature",
    id: 103,
    geometry: square(-156.4, 20.8),
    properties: { OBJECTID: 103, tmk: "2-1-003", zone: "A-1", acres: 8.0, tenant: "oahu" },
  },
];

const PROFILE_SPECS: Record<CapabilityProfileId, ProfileSpec> = {
  "full-stack": {
    capabilities: {
      query: true,
      filter: true,
      spatialFilter: true,
      pagination: true,
      count: true,
      extent: true,
      edit: true,
      stream: true,
      vectorTiles: true,
      rasterTiles: false,
    },
    rows: ALL_PARCELS,
  },
  "ogc-readonly": {
    capabilities: {
      query: true,
      filter: true,
      spatialFilter: true,
      pagination: true,
      count: true,
      extent: true,
      edit: false,
      stream: false,
      vectorTiles: false,
      rasterTiles: false,
    },
    rows: ALL_PARCELS,
  },
  "cloud-native-static": {
    capabilities: {
      query: true,
      filter: false,
      spatialFilter: false,
      pagination: false,
      count: false,
      extent: false,
      edit: false,
      stream: false,
      vectorTiles: true,
      rasterTiles: false,
    },
    rows: ALL_PARCELS,
  },
  "auth-rls-scoped": {
    capabilities: {
      query: true,
      filter: true,
      spatialFilter: true,
      pagination: true,
      count: true,
      extent: true,
      edit: false,
      stream: false,
      vectorTiles: false,
      rasterTiles: false,
    },
    rows: ALL_PARCELS.filter((row) => row.properties?.tenant === "maui"),
  },
};

function nextSeed(state: { value: number }): number {
  state.value = (state.value * 1664525 + 1013904223) >>> 0;
  return state.value;
}

/** Deterministic pairwise covering array: all 45 control pairs + 6 multi-control stress cases = 51 scenarios. */
function generateMatrixScenarios(): readonly MatrixScenario[] {
  const rng = { value: 0x51a7f321 };
  const scenarios: MatrixScenario[] = [];
  let index = 0;

  for (let i = 0; i < CONTROLS.length; i += 1) {
    for (let j = i + 1; j < CONTROLS.length; j += 1) {
      const picked = new Set<ControlKind>([CONTROLS[i], CONTROLS[j]]);
      if (nextSeed(rng) % 2 === 1) {
        picked.add(CONTROLS[nextSeed(rng) % CONTROLS.length]);
      }
      scenarios.push({
        id: `pair-${index + 1}`,
        controls: [...picked],
        mountOrder: MOUNT_ORDERS[index % MOUNT_ORDERS.length],
        profile: PROFILES[Math.floor(index / MOUNT_ORDERS.length) % PROFILES.length],
      });
      index += 1;
    }
  }

  for (let s = 0; s < 6; s += 1) {
    const subsetSize = s === 5 ? CONTROLS.length : 4 + s;
    scenarios.push({
      id: `stress-${s + 1}`,
      controls: CONTROLS.slice(0, subsetSize),
      mountOrder: MOUNT_ORDERS[s % MOUNT_ORDERS.length],
      profile: PROFILES[s % PROFILES.length],
    });
  }

  return scenarios;
}

const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

interface ListenerLedger {
  windowListeners: number;
  documentListeners: number;
  subscriptions: number;
  notifications: number;
}

function installGlobalListenerLedger(ledger: ListenerLedger): () => void {
  const cleanups: Array<() => void> = [];
  const wrap = (target: EventTarget, key: "windowListeners" | "documentListeners") => {
    const origAdd = target.addEventListener.bind(target);
    const origRemove = target.removeEventListener.bind(target);
    const active = new Map<string, Set<EventListenerOrEventListenerObject>>();
    const addSpy = vi.spyOn(target, "addEventListener").mockImplementation((type, listener, options) => {
      if (listener) {
        let set = active.get(type);
        if (!set) {
          set = new Set();
          active.set(type, set);
        }
        if (!set.has(listener)) {
          set.add(listener);
          ledger[key] += 1;
        }
      }
      origAdd(type, listener, options);
    });
    const removeSpy = vi.spyOn(target, "removeEventListener").mockImplementation((type, listener, options) => {
      if (listener) {
        const set = active.get(type);
        if (set?.delete(listener)) ledger[key] -= 1;
      }
      origRemove(type, listener, options);
    });
    cleanups.push(() => {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    });
  };
  wrap(window, "windowListeners");
  wrap(document, "documentListeners");
  return () => {
    for (const restore of cleanups) restore();
  };
}

async function openProfiledSource(
  profile: CapabilityProfileId,
): Promise<{ source: HonuaSource; dispose: () => Promise<void> }> {
  const honua = createHonua();
  const base = await honua.open({ id: `parcels-${profile}`, features: PROFILE_SPECS[profile].rows });
  const caps = PROFILE_SPECS[profile].capabilities;
  const source: HonuaSource = {
    id: base.id,
    protocol: base.protocol,
    url: base.url,
    inspect: async (options) => {
      const meta = await base.inspect(options);
      return { ...meta, capabilities: caps };
    },
    query: (query, options) => base.query(query, options),
    count: (query, options) => base.count(query, options),
    extent: (query, options) => base.extent(query, options),
    stream: (options) => base.stream(options),
    applyEdits: (edits, options) => base.applyEdits(edits, options),
  };
  return {
    source,
    dispose: async () => {
      await honua.dispose();
    },
  };
}

function createControlElement(kind: ControlKind): HonuaBaseElement {
  const tagMap: Record<ControlKind, string> = {
    map: "honua-map",
    indicator: "honua-indicator",
    chart: "honua-chart",
    "feature-table": "honua-feature-table",
    "feature-inspection": "honua-feature-inspection",
    "filter-builder": "honua-filter-builder",
    "layer-list": "honua-layer-list",
    legend: "honua-legend",
    search: "honua-search",
    export: "honua-export",
  };
  const el = document.createElement(tagMap[kind]) as HonuaBaseElement;
  el.id = `ctrl-${kind}`;
  if (kind === "indicator") {
    el.setAttribute("stat", "count");
  } else if (kind === "chart") {
    el.setAttribute("group-by", "zone");
    el.setAttribute("stat", "count");
  } else if (kind === "filter-builder") {
    el.setAttribute("fields", "zone,acres");
  } else if (kind === "search") {
    el.setAttribute("fields", "tmk,zone");
  } else if (kind === "export") {
    el.setAttribute("formats", "csv,geojson");
  } else if (kind === "feature-inspection") {
    el.setAttribute("fields", "tmk,zone,acres");
  }
  return el;
}

interface MountedHarness {
  readonly exploration: HonuaExplorationElement;
  readonly disposeSource: () => Promise<void>;
  readonly ledger: ListenerLedger;
  readonly elements: Map<ControlKind, HonuaBaseElement>;
  readonly restoreListeners: () => void;
}

async function mountScenario(scenario: MatrixScenario): Promise<MountedHarness> {
  const ledger: ListenerLedger = { windowListeners: 0, documentListeners: 0, subscriptions: 0, notifications: 0 };
  const restoreListeners = installGlobalListenerLedger(ledger);
  const { source, dispose: disposeSource } = await openProfiledSource(scenario.profile);
  const exploration = document.createElement("honua-exploration") as HonuaExplorationElement;
  exploration.id = "matrix-view";

  const origSubscribe = exploration.context.subscribe.bind(exploration.context);
  vi.spyOn(exploration.context, "subscribe").mockImplementation((listener, opts) => {
    ledger.subscriptions += 1;
    let active = true;
    const unsub = origSubscribe((snap) => {
      ledger.notifications += 1;
      listener(snap);
    }, opts);
    const dispose = () => {
      if (!active) return;
      active = false;
      ledger.subscriptions -= 1;
      unsub();
    };
    return Object.assign(dispose, { [Symbol.dispose]: dispose });
  });

  const orderedKinds = scenario.mountOrder === "reversed" ? [...scenario.controls].reverse() : [...scenario.controls];
  const elements = new Map<ControlKind, HonuaBaseElement>();
  for (const kind of orderedKinds) {
    elements.set(kind, createControlElement(kind));
  }

  const orderedEls = orderedKinds.map((kind) => elements.get(kind)!);
  if (scenario.mountOrder === "before-data") {
    exploration.append(...orderedEls);
    document.body.append(exploration);
    await exploration.context.attachSource(source);
  } else if (scenario.mountOrder === "after-data") {
    document.body.append(exploration);
    await exploration.context.attachSource(source);
    exploration.append(...orderedEls);
  } else if (scenario.mountOrder === "interleaved") {
    const mid = Math.ceil(orderedEls.length / 2);
    exploration.append(...orderedEls.slice(0, mid));
    document.body.append(exploration);
    await exploration.context.attachSource(source);
    exploration.append(...orderedEls.slice(mid));
  } else {
    exploration.append(...orderedEls);
    document.body.append(exploration);
    await exploration.context.attachSource(source);
  }

  await flushMicrotasks();
  return { exploration, disposeSource, ledger, elements, restoreListeners };
}

async function verifyBindingAndSelection(harness: MountedHarness, scenario: MatrixScenario): Promise<void> {
  const { exploration, elements, ledger } = harness;
  const ctx = exploration.context;
  const expectedCount = PROFILE_SPECS[scenario.profile].rows.length;

  for (const [kind, el] of elements) {
    expect(el.context, `${kind} should bind via context-request`).toBe(ctx);
  }
  expect(ctx.getSnapshot().features).toHaveLength(expectedCount);

  const indicator = elements.get("indicator") as HonuaIndicatorElement | undefined;
  if (indicator) {
    expect(indicator.textContent).toContain(String(expectedCount));
  }

  const target = PROFILE_SPECS[scenario.profile].rows[0];
  const beforeNotifs = ledger.notifications;
  ctx.selectFeature(target, { openDrawer: true });
  await flushMicrotasks();
  expect(ctx.getSnapshot().selectedFeatureId).toBe(String(target.id));
  // Bounded notification fan-out (no feedback / echo loops).
  expect(ledger.notifications - beforeNotifs).toBeLessThanOrEqual(elements.size + 4);

  const inspection = elements.get("feature-inspection");
  if (inspection) {
    expect(inspection.querySelector(".honua-drawer.is-open")).not.toBeNull();
    expect(inspection.textContent).toContain("2-1-001");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushMicrotasks();
    expect(ctx.getSnapshot().drawerOpen).toBe(false);
  }

  ctx.selectFeature(null, { openDrawer: false });
  await flushMicrotasks();
}

async function verifyFilterCompositionAndExport(harness: MountedHarness, scenario: MatrixScenario): Promise<void> {
  const { exploration, elements } = harness;
  const ctx = exploration.context;
  const caps = PROFILE_SPECS[scenario.profile].capabilities;
  const chart = elements.get("chart");
  const builder = elements.get("filter-builder");
  const search = elements.get("search");
  const exp = elements.get("export");

  if (builder && !caps.filter) {
    const applyBtn = builder.querySelector<HTMLButtonElement>("[data-fb-apply]");
    expect(applyBtn?.disabled).toBe(true);
  }

  let chartOwner: string | null = null;
  if (chart) {
    const beforeKeys = new Set(Object.keys(ctx.getSnapshot().filterClauses));
    const btn = chart.querySelector<HTMLButtonElement>('button[data-category="R-1"]');
    expect(btn).not.toBeNull();
    expect(btn?.disabled).toBe(!caps.filter);
    btn?.click();
    await flushMicrotasks();
    chartOwner = Object.keys(ctx.getSnapshot().filterClauses).find((k) => !beforeKeys.has(k)) ?? null;
    if (caps.filter) {
      expect(chartOwner).not.toBeNull();
      expect(ctx.getSnapshot().features.every((f) => f.properties?.zone === "R-1")).toBe(true);
    } else {
      expect(chartOwner).toBeNull();
      expect(ctx.getSnapshot().features).toHaveLength(PROFILE_SPECS[scenario.profile].rows.length);
    }
  }

  let builderOwner: string | null = null;
  if (builder && caps.filter) {
    const beforeKeys = new Set(Object.keys(ctx.getSnapshot().filterClauses));
    const fieldSel = builder.querySelector<HTMLSelectElement>("[data-fb-field]")!;
    const opSel = builder.querySelector<HTMLSelectElement>("[data-fb-op]")!;
    const valInput = builder.querySelector<HTMLInputElement>("[data-fb-value]")!;
    const applyBtn = builder.querySelector<HTMLButtonElement>("[data-fb-apply]")!;
    fieldSel.value = "acres";
    opSel.value = "gte";
    valInput.value = "2";
    applyBtn.click();
    await flushMicrotasks();
    builderOwner = Object.keys(ctx.getSnapshot().filterClauses).find((k) => !beforeKeys.has(k)) ?? null;
    expect(builderOwner).not.toBeNull();
    expect(ctx.getSnapshot().features.every((f) => Number(f.properties?.acres) >= 2)).toBe(true);
  }

  if (chartOwner && builderOwner) {
    expect(ctx.getSnapshot().features).toHaveLength(1);
    expect(ctx.getSnapshot().features[0].properties?.tmk).toBe("2-1-001");
    // Removing chart filter leaves builder filter intact.
    ctx.setFilter(chartOwner, null);
    await flushMicrotasks();
    expect(ctx.getSnapshot().filterClauses[chartOwner]).toBeUndefined();
    expect(ctx.getSnapshot().filterClauses[builderOwner]).toBeDefined();
    expect(ctx.getSnapshot().features.every((f) => Number(f.properties?.acres) >= 2)).toBe(true);
  }

  if (search) {
    const input = search.querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();
  }

  if (exp) {
    const visibleCount = ctx.getSnapshot().features.length;
    const csvBtn = exp.querySelector<HTMLButtonElement>('[data-export-format="csv"]');
    expect(csvBtn).not.toBeNull();
    expect(csvBtn?.disabled).toBe(visibleCount === 0);
    if (visibleCount > 0 && csvBtn) {
      const exported: Array<{ count: number; format: string }> = [];
      exp.addEventListener("honua:export", (ev) => {
        exported.push((ev as CustomEvent<{ count: number; format: string }>).detail);
      });
      const origCreate = URL.createObjectURL;
      const origRevoke = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn(() => "blob:mock");
      URL.revokeObjectURL = vi.fn();
      try {
        csvBtn.click();
        await flushMicrotasks();
      } finally {
        URL.createObjectURL = origCreate;
        URL.revokeObjectURL = origRevoke;
      }
      expect(exported).toHaveLength(1);
      expect(exported[0]).toMatchObject({ format: "csv", count: visibleCount });
    }
  }
}

async function verifyUnmountRemountAndLeaks(harness: MountedHarness): Promise<void> {
  const { exploration, disposeSource, elements, ledger, restoreListeners } = harness;
  const firstEl = elements.values().next().value;
  if (firstEl) {
    const subsBefore = ledger.subscriptions;
    firstEl.remove();
    await flushMicrotasks();
    expect(ledger.subscriptions).toBeLessThan(subsBefore);

    exploration.append(firstEl);
    await flushMicrotasks();
    expect(firstEl.context).toBe(exploration.context);
    expect(ledger.subscriptions).toBe(subsBefore);
  }

  for (const el of elements.values()) el.remove();
  exploration.remove();
  await flushMicrotasks();

  expect(exploration.context.isDisposed).toBe(true);
  expect(ledger.subscriptions).toBe(0);
  expect(ledger.windowListeners).toBe(0);
  expect(ledger.documentListeners).toBe(0);

  restoreListeners();
  await disposeSource();
}

const SCENARIOS = generateMatrixScenarios();

describe("exploration combinatorial fuzz matrix (51 pairwise combinations)", () => {
  beforeAll(() => {
    defineHonuaElements();
  });

  beforeEach(() => {
    document.body.replaceChildren();
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("achieves 100% pairwise coverage over all 10 controls, 4 mount orders, and 4 capability profiles", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(50);
    const seenPairs = new Set<string>();
    const seenOrders = new Set<MountOrder>();
    const seenProfiles = new Set<CapabilityProfileId>();

    for (const scenario of SCENARIOS) {
      seenOrders.add(scenario.mountOrder);
      seenProfiles.add(scenario.profile);
      for (let i = 0; i < scenario.controls.length; i += 1) {
        for (let j = i + 1; j < scenario.controls.length; j += 1) {
          seenPairs.add([scenario.controls[i], scenario.controls[j]].sort().join("+"));
        }
      }
    }

    expect(seenPairs.size).toBe((CONTROLS.length * (CONTROLS.length - 1)) / 2);
    expect(seenOrders.size).toBe(MOUNT_ORDERS.length);
    expect(seenProfiles.size).toBe(PROFILES.length);
  });

  it.each(SCENARIOS)("$id [$mountOrder | $profile] ($controls)", async (scenario) => {
    const harness = await mountScenario(scenario);
    await verifyBindingAndSelection(harness, scenario);
    await verifyFilterCompositionAndExport(harness, scenario);
    await verifyUnmountRemountAndLeaks(harness);
  });
});
