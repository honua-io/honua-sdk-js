// @vitest-environment jsdom

import type { HonuaBaseElement, HonuaExplorationElement } from "@honua/ui";
import { defineHonuaElements } from "@honua/ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTROLS,
  type CapabilityProfileId,
  MOUNT_ORDERS,
  type MatrixScenario,
  type MountOrder,
  type MountedHarness,
  PROFILES,
  PROFILE_SPECS,
  flushMicrotasks,
  generateMatrixScenarios,
  mountScenario,
  verifyBindingAndSelection,
} from "./support/exploration-matrix.js";

async function applyChartFilter(
  ctx: HonuaExplorationElement["context"],
  chart: HonuaBaseElement,
  scenario: MatrixScenario,
): Promise<string | null> {
  const caps = PROFILE_SPECS[scenario.profile].capabilities;
  const beforeKeys = new Set(Object.keys(ctx.getSnapshot().filterClauses));
  const btn = chart.querySelector<HTMLButtonElement>('button[data-category="R-1"]');
  expect(btn).not.toBeNull();
  expect(btn?.disabled).toBe(!caps.filter);
  btn?.click();
  await flushMicrotasks();
  const owner = Object.keys(ctx.getSnapshot().filterClauses).find((k) => !beforeKeys.has(k)) ?? null;
  if (caps.filter) {
    expect(owner).not.toBeNull();
    expect(ctx.getSnapshot().features.every((f) => f.properties?.zone === "R-1")).toBe(true);
  } else {
    expect(owner).toBeNull();
    expect(ctx.getSnapshot().features).toHaveLength(PROFILE_SPECS[scenario.profile].rows.length);
  }
  return owner;
}

async function applyBuilderFilter(
  ctx: HonuaExplorationElement["context"],
  builder: HonuaBaseElement,
): Promise<string | null> {
  const beforeKeys = new Set(Object.keys(ctx.getSnapshot().filterClauses));
  builder.querySelector<HTMLSelectElement>("[data-fb-field]")!.value = "acres";
  builder.querySelector<HTMLSelectElement>("[data-fb-op]")!.value = "gte";
  builder.querySelector<HTMLInputElement>("[data-fb-value]")!.value = "2";
  builder.querySelector<HTMLButtonElement>("[data-fb-apply]")!.click();
  await flushMicrotasks();
  const owner = Object.keys(ctx.getSnapshot().filterClauses).find((k) => !beforeKeys.has(k)) ?? null;
  expect(owner).not.toBeNull();
  expect(ctx.getSnapshot().features.every((f) => Number(f.properties?.acres) >= 2)).toBe(true);
  return owner;
}

async function verifyCsvExport(ctx: HonuaExplorationElement["context"], exp: HonuaBaseElement): Promise<void> {
  const visibleCount = ctx.getSnapshot().features.length;
  const csvBtn = exp.querySelector<HTMLButtonElement>('[data-export-format="csv"]');
  expect(csvBtn).not.toBeNull();
  expect(csvBtn?.disabled).toBe(visibleCount === 0);
  if (visibleCount === 0 || !csvBtn) return;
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

async function verifyFilterCompositionAndExport(harness: MountedHarness, scenario: MatrixScenario): Promise<void> {
  const { exploration, elements } = harness;
  const ctx = exploration.context;
  const caps = PROFILE_SPECS[scenario.profile].capabilities;
  const chart = elements.get("chart");
  const builder = elements.get("filter-builder");
  const search = elements.get("search");
  const exp = elements.get("export");

  if (builder && !caps.filter) expect(builder.querySelector<HTMLButtonElement>("[data-fb-apply]")?.disabled).toBe(true);
  const chartOwner = chart ? await applyChartFilter(ctx, chart, scenario) : null;
  const builderOwner = builder && caps.filter ? await applyBuilderFilter(ctx, builder) : null;
  if (chartOwner && builderOwner) {
    expect(ctx.getSnapshot().features).toHaveLength(1);
    expect(ctx.getSnapshot().features[0].properties?.tmk).toBe("2-1-001");
    ctx.setFilter(chartOwner, null);
    await flushMicrotasks();
    expect(ctx.getSnapshot().filterClauses[chartOwner]).toBeUndefined();
    expect(ctx.getSnapshot().filterClauses[builderOwner]).toBeDefined();
    expect(ctx.getSnapshot().features.every((f) => Number(f.properties?.acres) >= 2)).toBe(true);
  }
  if (search) expect(search.querySelector<HTMLInputElement>("input")).not.toBeNull();
  if (exp) await verifyCsvExport(ctx, exp);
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

describe("exploration combinatorial fuzz matrix (51 pairwise combinations)", () => {
  it.each(SCENARIOS)("$id [$mountOrder | $profile] ($controls)", async (scenario) => {
    const harness = await mountScenario(scenario);
    await verifyBindingAndSelection(harness, scenario);
    await verifyFilterCompositionAndExport(harness, scenario);
    await verifyUnmountRemountAndLeaks(harness);
  });
});
