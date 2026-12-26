// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import { type HonuaEditorElement, detectFieldConflicts, registerHonuaEditor } from "../src/editor.js";

registerHonuaEditor();

const okReply = () => ({
  rollbackOnFailure: true,
  committed: true,
  adds: [],
  updates: [{ id: 1, success: true }],
  deletes: [],
});

describe("editor optimistic conflict detection", () => {
  it("reports conflicts only for fields modified differently on both client and server", () => {
    const conflicts = detectFieldConflicts(
      { zone: "R-1", owner: "Ana", acres: 2 },
      { zone: "C-1", owner: "Ana", acres: 3 },
      { zone: "A-1", owner: "Ben", acres: 3 },
    );
    expect(conflicts).toEqual([{ field: "zone", base: "R-1", local: "C-1", server: "A-1" }]);
  });

  it("blocks save with conflict details when the same field changed, and merges disjoint edits", async () => {
    const applyEdits = vi.fn(async () => okReply());
    const readCurrent = vi.fn(async () => ({
      type: "Feature" as const,
      id: 1,
      geometry: null,
      properties: { zone: "A-1", owner: "Ben" },
    }));
    const cx = createExplorationContext();
    const row = { type: "Feature" as const, id: 1, geometry: null, properties: { zone: "R-1", owner: "Ana" } };
    cx.setFeatures([row], { sourceId: "parcels" });
    cx.selectFeature(row);
    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.context = cx;
    editor.source = { id: "parcels", applyEdits, readCurrent };
    document.body.appendChild(editor);
    editor.setFieldValue("zone", "C-1");
    expect(await editor.save()).toMatchObject({
      ok: false,
      outcome: "conflict",
      conflicts: [{ field: "zone", base: "R-1", local: "C-1", server: "A-1" }],
    });
    expect(applyEdits).not.toHaveBeenCalled();
    editor.reset();
    editor.setFieldValue("notes", "checked");
    expect(await editor.save()).toMatchObject({ ok: true, outcome: "saved" });
    expect(applyEdits).toHaveBeenCalledTimes(1);
    expect(applyEdits.mock.calls[0]?.[0]).toEqual({
      updates: [{ type: "Feature", id: 1, properties: { notes: "checked" } }],
    });
    editor.remove();
    cx.dispose();
  });
});
