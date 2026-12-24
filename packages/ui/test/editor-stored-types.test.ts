// @vitest-environment jsdom
import type { FeatureEdits } from "@honua/sdk";
import { describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import { type EditorFieldSchema, type HonuaEditorElement, registerHonuaEditor } from "../src/editor.js";

/** Type a value into the form of a feature, save it, and return what the source gets and what the form showed. */
async function saveTyped(field: Omit<EditorFieldSchema, "name">, stored: unknown, typed: string) {
  registerHonuaEditor();
  const feature = {
    type: "Feature" as const,
    id: 1,
    geometry: { type: "Point" as const, coordinates: [0, 0] },
    properties: { value: stored },
  };
  const applyEdits = vi.fn(async (_edits: FeatureEdits) => ({
    rollbackOnFailure: true,
    committed: true,
    adds: [],
    updates: [{ id: 1, success: true }],
    deletes: [],
  }));
  const context = createExplorationContext({ features: [feature], sourceId: "assets" });
  context.selectFeature(feature);
  const editor = document.createElement("honua-editor") as HonuaEditorElement;
  editor.schema = [{ name: "value", ...field }];
  editor.source = { id: "assets", applyEdits };
  editor.context = context;
  document.body.append(editor);
  await new Promise((resolve) => setTimeout(resolve));
  const input = () => editor.querySelector<HTMLInputElement>('[data-editor-field="value"]')!;
  const shownBefore = input().value;
  input().value = typed;
  input().dispatchEvent(new Event("change", { bubbles: true }));
  await editor.save();
  const shown = input().value;
  editor.remove();
  context.dispose();
  return { saved: applyEdits.mock.calls[0]?.[0].updates?.[0].properties?.value, shownBefore, shown };
}

describe("a date", () => {
  it.each([
    ["with an offset behind UTC", "2026-12-23T22:00:00-10:00", "2026-12-24", "2026-12-24T22:00:00-10:00"],
    ["with an offset ahead of UTC", "2026-12-24T03:00:00+09:00", "2026-12-23", "2026-12-26T03:00:00+09:00"],
    ["in UTC", "2026-12-23T18:30:00Z", "2026-12-23", "2026-12-25T18:30:00Z"],
    ["without an offset", "2026-12-23T23:30:00", "2026-12-23", "2026-12-25T23:30:00"],
    ["with a space before the time", "2026-12-23 23:30:00", "2026-12-23", "2026-12-25 23:30:00"],
    ["without a time", "2026-12-23", "2026-12-23", "2026-12-25"],
    ["as milliseconds", Date.UTC(2026, 11, 23, 18, 30), "2026-12-23", Date.UTC(2026, 11, 25, 18, 30)],
  ])("%s keeps its time and shows the day that was picked", async (...[, stored, shownBefore, saved]) => {
    const day = "2026-12-25";
    expect(await saveTyped({ type: "date" }, stored, day)).toEqual({ saved, shownBefore, shown: day });
  });

  it.each(["2026-12-23", "2026-12-23T18:30:00Z", Date.UTC(2026, 11, 23)])(
    "%s becomes null when cleared",
    async (stored) => {
      expect((await saveTyped({ type: "date" }, stored, "")).saved).toBeNull();
    },
  );
});

describe("a number", () => {
  it("that a number would round is saved with its own digits", async () => {
    const { saved } = await saveTyped({ type: "number" }, "9007199254740993", "9007199254740995");
    expect(saved).toBe("9007199254740995");
  });

  it("stays a number in a field of large decimal numbers", async () => {
    expect((await saveTyped({ type: "number" }, 1e20, "200000000000000000000")).saved).toBe(2e20);
  });

  it.each([
    ["42", 42],
    ["-1.5", -1.5],
    ["", null],
  ])("typed as %j is saved as %j", async (typed, saved) => {
    expect((await saveTyped({ type: "number" }, 7, typed)).saved).toBe(saved);
  });
});

describe("a choice", () => {
  const codes = { type: "select", options: ["1", "2"] } as const;
  const numbers = { type: "select", options: [1, { value: 2, label: "Two" }] } as const;
  it.each([
    ["over a stored number", codes, 1, "2", 2],
    ["over a stored text", codes, "1", "2", "2"],
    ["of a numeric option for an empty field", numbers, null, "2", 2],
    ["of nothing over a stored number", codes, 1, "", null],
    ["of nothing over a stored text", codes, "1", "", ""],
  ])("%s is saved with the type of the field", async (...[, field, stored, typed, saved]) => {
    expect(await saveTyped(field, stored, typed)).toMatchObject({ saved, shown: typed });
  });
});
