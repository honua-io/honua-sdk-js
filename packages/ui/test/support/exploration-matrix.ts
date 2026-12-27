import { createHonua } from "@honua/sdk";
import type { HonuaSource, SourceCapabilities } from "@honua/sdk";
import type { HonuaBaseElement, HonuaExplorationElement, HonuaIndicatorElement } from "@honua/ui";
import type { Feature } from "geojson";
import { expect, vi } from "vitest";

export const CONTROLS = [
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

export type ControlKind = (typeof CONTROLS)[number];
export type MountOrder = "before-data" | "after-data" | "interleaved" | "reversed";
export type CapabilityProfileId = "full-stack" | "ogc-readonly" | "cloud-native-static" | "auth-rls-scoped";

export interface MatrixScenario {
  readonly id: string;
  readonly controls: readonly ControlKind[];
  readonly mountOrder: MountOrder;
  readonly profile: CapabilityProfileId;
}

interface ProfileSpec {
  readonly capabilities: SourceCapabilities;
  readonly rows: readonly Feature[];
}

export const MOUNT_ORDERS: readonly MountOrder[] = ["before-data", "after-data", "interleaved", "reversed"];
export const PROFILES: readonly CapabilityProfileId[] = [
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

const FULL_CAPS: SourceCapabilities = {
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
};

const READONLY_CAPS: SourceCapabilities = { ...FULL_CAPS, edit: false, stream: false, vectorTiles: false };

const STATIC_CAPS: SourceCapabilities = {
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
};

export const PROFILE_SPECS: Record<CapabilityProfileId, ProfileSpec> = {
  "full-stack": { capabilities: FULL_CAPS, rows: ALL_PARCELS },
  "ogc-readonly": { capabilities: READONLY_CAPS, rows: ALL_PARCELS },
  "cloud-native-static": { capabilities: STATIC_CAPS, rows: ALL_PARCELS },
  "auth-rls-scoped": {
    capabilities: READONLY_CAPS,
    rows: ALL_PARCELS.filter((row) => row.properties?.tenant === "maui"),
  },
};

function nextSeed(seed: number): number {
  return (seed * 1664525 + 1013904223) >>> 0;
}

/** Deterministic pairwise covering array: all 45 control pairs + 6 multi-control stress cases = 51 scenarios. */
export function generateMatrixScenarios(): readonly MatrixScenario[] {
  let seed = 0x51a7f321;
  const scenarios: MatrixScenario[] = [];
  let index = 0;

  for (let i = 0; i < CONTROLS.length; i += 1) {
    for (let j = i + 1; j < CONTROLS.length; j += 1) {
      const picked = new Set<ControlKind>([CONTROLS[i], CONTROLS[j]]);
      seed = nextSeed(seed);
      if (seed % 2 === 1) {
        seed = nextSeed(seed);
        picked.add(CONTROLS[seed % CONTROLS.length]);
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

export const flushMicrotasks = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

export interface ListenerLedger {
  windowListeners: number;
  documentListeners: number;
  subscriptions: number;
  notifications: number;
}

function wrapEventTarget(
  target: EventTarget,
  ledger: ListenerLedger,
  key: "windowListeners" | "documentListeners",
): () => void {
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
  return () => {
    addSpy.mockRestore();
    removeSpy.mockRestore();
  };
}

function installGlobalListenerLedger(ledger: ListenerLedger): () => void {
  const restoreWindow = wrapEventTarget(window, ledger, "windowListeners");
  const restoreDocument = wrapEventTarget(document, ledger, "documentListeners");
  return () => {
    restoreWindow();
    restoreDocument();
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
    inspect: async (options) => ({ ...(await base.inspect(options)), capabilities: caps }),
    query: (query, options) => base.query(query, options),
    count: (query, options) => base.count(query, options),
    extent: (query, options) => base.extent(query, options),
    stream: (options) => base.stream(options),
    applyEdits: (edits, options) => base.applyEdits(edits, options),
  };
  return { source, dispose: async () => honua.dispose() };
}

const CONTROL_TAGS: Record<ControlKind, string> = {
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

function createControlElement(kind: ControlKind): HonuaBaseElement {
  const el = document.createElement(CONTROL_TAGS[kind]) as HonuaBaseElement;
  el.id = `ctrl-${kind}`;
  if (kind === "indicator") el.setAttribute("stat", "count");
  else if (kind === "chart") {
    el.setAttribute("group-by", "zone");
    el.setAttribute("stat", "count");
  } else if (kind === "filter-builder") el.setAttribute("fields", "zone,acres");
  else if (kind === "search") el.setAttribute("fields", "tmk,zone");
  else if (kind === "export") el.setAttribute("formats", "csv,geojson");
  else if (kind === "feature-inspection") el.setAttribute("fields", "tmk,zone,acres");
  return el;
}

export interface MountedHarness {
  readonly exploration: HonuaExplorationElement;
  readonly disposeSource: () => Promise<void>;
  readonly ledger: ListenerLedger;
  readonly elements: Map<ControlKind, HonuaBaseElement>;
  readonly restoreListeners: () => void;
}

function trackSubscriptions(exploration: HonuaExplorationElement, ledger: ListenerLedger): void {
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
}

async function attachInOrder(
  exploration: HonuaExplorationElement,
  source: HonuaSource,
  order: { readonly mountOrder: MountOrder; readonly orderedEls: readonly HonuaBaseElement[] },
): Promise<void> {
  if (order.mountOrder === "after-data") {
    document.body.append(exploration);
    await exploration.context.attachSource(source);
    exploration.append(...order.orderedEls);
  } else if (order.mountOrder === "interleaved") {
    const mid = Math.ceil(order.orderedEls.length / 2);
    exploration.append(...order.orderedEls.slice(0, mid));
    document.body.append(exploration);
    await exploration.context.attachSource(source);
    exploration.append(...order.orderedEls.slice(mid));
  } else {
    exploration.append(...order.orderedEls);
    document.body.append(exploration);
    await exploration.context.attachSource(source);
  }
}

export async function mountScenario(scenario: MatrixScenario): Promise<MountedHarness> {
  const ledger: ListenerLedger = { windowListeners: 0, documentListeners: 0, subscriptions: 0, notifications: 0 };
  const restoreListeners = installGlobalListenerLedger(ledger);
  const { source, dispose: disposeSource } = await openProfiledSource(scenario.profile);
  const exploration = document.createElement("honua-exploration") as HonuaExplorationElement;
  exploration.id = "matrix-view";
  trackSubscriptions(exploration, ledger);

  const orderedKinds = scenario.mountOrder === "reversed" ? [...scenario.controls].reverse() : [...scenario.controls];
  const elements = new Map<ControlKind, HonuaBaseElement>(
    orderedKinds.map((kind) => [kind, createControlElement(kind)]),
  );
  const orderedEls = orderedKinds.map((kind) => elements.get(kind)!);
  await attachInOrder(exploration, source, { mountOrder: scenario.mountOrder, orderedEls });
  await flushMicrotasks();
  return { exploration, disposeSource, ledger, elements, restoreListeners };
}

export async function verifyBindingAndSelection(harness: MountedHarness, scenario: MatrixScenario): Promise<void> {
  const { exploration, elements, ledger } = harness;
  const ctx = exploration.context;
  const expectedCount = PROFILE_SPECS[scenario.profile].rows.length;
  for (const [kind, el] of elements) expect(el.context, `${kind} should bind via context-request`).toBe(ctx);
  expect(ctx.getSnapshot().features).toHaveLength(expectedCount);
  const indicator = elements.get("indicator") as HonuaIndicatorElement | undefined;
  if (indicator) expect(indicator.textContent).toContain(String(expectedCount));

  const target = PROFILE_SPECS[scenario.profile].rows[0];
  const beforeNotifs = ledger.notifications;
  ctx.selectFeature(target, { openDrawer: true });
  await flushMicrotasks();
  expect(ctx.getSnapshot().selectedFeatureId).toBe(String(target.id));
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
