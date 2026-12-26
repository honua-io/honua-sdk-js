// @vitest-environment jsdom
import type { HonuaSource } from "@honua/sdk";
import { createExplorationContext, defineHonuaElements } from "@honua/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type HonuaEditorElement, registerHonuaEditor } from "../src/editor.js";
import { settle, show, textOf } from "./support/dashboard.js";

beforeAll(() => {
  defineHonuaElements();
  registerHonuaEditor();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("eval-js-apps regressions", () => {
  it("reports loading and failed status from computeMetric and readGroups instead of ready zero", async () => {
    const empty = createExplorationContext();
    expect(empty.computeMetric("count")).toMatchObject({ status: "ready", value: 0 });
    expect(empty.readGroups("category")).toMatchObject({ status: "ready", groups: [] });
    empty.dispose();

    let rejectInspect: (err: Error) => void = () => {};
    let inspectStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      inspectStarted = resolve;
    });
    const pendingSource: HonuaSource = {
      id: "slow-layer",
      protocol: "geoservices",
      inspect: () =>
        new Promise((_resolve, reject) => {
          rejectInspect = reject;
          inspectStarted();
        }),
      query: async () => {
        throw new Error("Database exploded");
      },
      count: async () => 0,
      extent: async () => null,
      stream: () => {
        throw new Error("no stream");
      },
      applyEdits: async () => {
        throw new Error("read-only");
      },
    };

    const ctx = createExplorationContext();
    const attaching = ctx.attachSource(pendingSource);
    await started;
    expect(ctx.computeMetric("sum", "amount")).toMatchObject({ status: "loading" });
    expect(ctx.computeMetric("sum", "amount").value).toBeNaN();
    expect(ctx.readGroups("category", "sum", "amount")).toEqual({ status: "loading", groups: [] });

    rejectInspect(new Error("Database exploded"));
    await attaching;
    expect(ctx.getSnapshot().error).toBe("Database exploded");
    expect(ctx.computeMetric("sum", "amount")).toMatchObject({ status: "failed" });
    expect(ctx.computeMetric("sum", "amount").value).toBeNaN();
    expect(ctx.readGroups("category", "sum", "amount")).toEqual({ status: "failed", groups: [] });
    ctx.dispose();
  });

  it("renders a histogram using x-field when field and value-field are omitted", async () => {
    const dashboard = show('<honua-chart type="histogram" x-field="amount" bins="4" label="Amounts"></honua-chart>');
    dashboard.context.setFeatures(
      [
        { type: "Feature", id: 1, geometry: null, properties: { category: "A", amount: 10 } },
        { type: "Feature", id: 2, geometry: null, properties: { category: "B", amount: 25 } },
        { type: "Feature", id: 3, geometry: null, properties: { category: "A", amount: 40 } },
        { type: "Feature", id: 4, geometry: null, properties: { category: "C", amount: 100 } },
      ],
      { sourceId: "items" },
    );
    await settle();
    const text = textOf("honua-chart");
    expect(text).toContain("4 bins");
    expect(text).not.toContain("No numeric values");
    dashboard.remove();
  });

  it("preserves synchronous edits made right after selectFeature before the microtask fires", async () => {
    const applyEdits = vi.fn(async () => ({
      rollbackOnFailure: true,
      committed: true,
      adds: [],
      updates: [{ id: 1, success: true }],
      deletes: [],
    }));
    const ctx = createExplorationContext();
    const row = {
      type: "Feature" as const,
      id: 1,
      geometry: { type: "Point" as const, coordinates: [-122.4, 37.7] },
      properties: { name: "Alpha", amount: 10 },
    };
    ctx.setFeatures([row], { sourceId: "items" });

    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.context = ctx;
    editor.source = { id: "items", applyEdits };
    document.body.appendChild(editor);

    // Select and edit synchronously without waiting for the context microtask
    ctx.selectFeature(row);
    editor.setFieldValue("name", "Alpha Updated");
    const saved = await editor.save();
    expect(saved).toMatchObject({ ok: true, outcome: "saved" });
    expect(applyEdits).toHaveBeenCalledTimes(1);
    expect(applyEdits.mock.calls[0]?.[0]).toEqual({
      updates: [{ type: "Feature", id: 1, properties: { name: "Alpha Updated" } }],
    });

    // Same for setGeometry immediately after selecting another feature
    const row2 = {
      type: "Feature" as const,
      id: 2,
      geometry: { type: "Point" as const, coordinates: [-122.3, 37.8] },
      properties: { name: "Beta", amount: 25 },
    };
    ctx.upsertFeature(row2);
    ctx.selectFeature(row2);
    const nextGeom = { type: "Point" as const, coordinates: [-122.0, 38.0] };
    editor.setGeometry(nextGeom);
    const moved = await editor.save();
    expect(moved).toMatchObject({ ok: true, outcome: "saved" });
    expect(applyEdits).toHaveBeenCalledTimes(2);
    expect(applyEdits.mock.calls[1]?.[0]).toEqual({
      updates: [{ type: "Feature", id: 2, properties: {}, geometry: nextGeom }],
    });

    editor.remove();
    ctx.dispose();
  });
});
