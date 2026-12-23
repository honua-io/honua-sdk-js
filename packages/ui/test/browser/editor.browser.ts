import type { HonuaExplorationElement } from "@honua/ui";
import type { EditorSaveResult, HonuaEditorElement } from "@honua/ui/editor";
import type { Page } from "@playwright/test";
import { beforeEach, expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

type SentRow = { readonly properties: Readonly<Record<string, unknown>> };

const opened = openPageForEachTest();
let page: Page;
beforeEach(async () => {
  ({ page } = opened);
  await openEditor();
});

/** Show one place in the editor, with a source that records what it is asked to save. */
const openEditor = () =>
  page.evaluate(() => {
    const features = ["Harbor", "Market"].map((name, index) => ({
      type: "Feature" as const,
      id: index + 1,
      geometry: { type: "Point" as const, coordinates: [10 + index, 50] },
      properties: { name, status: index ? null : "open", capacity: 12, depth: null, opened: null, staffed: false },
    }));
    honua.registerHonuaSource("places", { id: "places", features });
    document.body.innerHTML =
      '<honua-exploration source="places"><honua-editor></honua-editor></honua-exploration><button id="after">After</button>';
    const editor = document.querySelector<HonuaEditorElement>("honua-editor")!;
    editor.schema = [
      { name: "name", type: "string" },
      { name: "status", type: "select", options: ["open", "closed"] },
      { name: "capacity", type: "number" },
      { name: "staffed", type: "boolean" },
      { name: "depth", type: "number" },
      { name: "opened", type: "date" },
    ];
    const sent: SentRow[] = [];
    const saves: EditorSaveResult[] = [];
    editor.source = {
      id: "places",
      applyEdits: async ({ updates = [] }) => {
        sent.push(...(updates as SentRow[]));
        return {
          rollbackOnFailure: true,
          committed: true,
          adds: [],
          deletes: [],
          updates: updates.map(({ id }) => ({ id, success: true })),
        };
      },
    } as unknown as HonuaEditorElement["source"];
    editor.addEventListener("honua-edit-saved", (event) => saves.push((event as CustomEvent).detail));
    Object.assign(globalThis, { sent, saves });
    const { context } = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    context.selectFeature(context.getSnapshot().allFeatures[0]);
  });

const sentProperties = () =>
  page.evaluate(() => (globalThis as unknown as { sent: SentRow[] }).sent.map(({ properties }) => properties));

/** New rows arrive for the other place, as they do from a feature stream. */
const refreshData = (capacity: number) =>
  page.locator("honua-exploration").evaluate((element, value) => {
    const { context } = element as HonuaExplorationElement;
    const market = context.getSnapshot().allFeatures[1];
    context.upsertFeature({ ...market, properties: { ...market.properties, capacity: value } });
  }, capacity);

const field = (name: string) => page.locator(`[data-editor-field="${name}"]`);

it("saves with the first click on Save after typing", async () => {
  await field("name").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" North");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(sentProperties).toEqual([{ name: "Harbor North" }]);
  await expect.poll(() => page.locator(".honua-panel-meta").innerText()).toBe("Saved");
});

it("keeps the caret, the focus and what was typed while the data refreshes", async () => {
  await field("name").click();
  await page.keyboard.press("Home");
  for (const [index, letter] of [..."Old "].entries()) {
    await page.keyboard.type(letter);
    await refreshData(20 + index);
  }
  expect(await field("name").inputValue()).toBe("Old Harbor");
  const caret = await field("name").evaluate((input) => [
    document.activeElement === input,
    (input as HTMLInputElement).selectionStart,
  ]);
  expect(caret).toEqual([true, 4]);
});

it.each([
  ["depth", "-5", -5],
  ["depth", "1e2", 100],
  ["opened", "01152026", "2026-01-15"],
])("keeps a value of %s that is not complete while the data refreshes", async (name, keys, saved) => {
  await field(name).focus();
  for (const [index, key] of [...keys].entries()) {
    await page.keyboard.type(key);
    await refreshData(20 + index);
  }
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(sentProperties).toEqual([{ [name]: saved }]);
});

it("clears a value that is not complete with a click on Reset", async () => {
  await field("name").fill("Pier");
  await field("depth").focus();
  await page.keyboard.type("-");
  await page.getByRole("button", { name: "Reset" }).click();
  await field("depth").focus();
  await page.keyboard.type("5");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(sentProperties).toEqual([{ depth: 5 }]);
});

it("does not write what was typed for one feature into the next one", async () => {
  await field("name").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" North");
  await page.locator("honua-exploration").evaluate((element) => {
    const { context } = element as HonuaExplorationElement;
    context.selectFeature(context.getSnapshot().allFeatures[1]);
  });
  await expect.poll(() => field("name").inputValue()).toBe("Market");
  await page.locator("#after").click();
  const { draftProperties, isDirty } = await page.locator("honua-editor").evaluate((editor) => {
    const { draftProperties, isDirty } = editor as HonuaEditorElement;
    return { draftProperties, isDirty };
  });
  expect(draftProperties.name).toBe("Market");
  expect(isDirty).toBe(false);
});

it("moves from field to field with the keyboard and keeps each change", async () => {
  await field("name").fill("Pier");
  await page.keyboard.press("Tab");
  await page.keyboard.press("c");
  await page.keyboard.press("Tab");
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  expect(await page.locator("honua-editor").evaluate((e) => (e as HonuaEditorElement).draftProperties)).toEqual({
    name: "Pier",
    status: "closed",
    capacity: 7,
    depth: null,
    opened: null,
    staffed: false,
  });
  await field("opened").focus();
  for (let part = 0; part < 4; part += 1) await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Undo");
});

it("shows the stored values again after a click on Undo and on Reset", async () => {
  await field("name").fill("Pier");
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await field("name").inputValue()).toBe("Harbor");
  await field("capacity").fill("99");
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "Reset" }).click();
  expect(await field("capacity").inputValue()).toBe("12");
});

it("keeps the focus on a checkbox that the keyboard switches", async () => {
  await field("staffed").focus();
  await page.keyboard.press("Space");
  await expect.poll(() => page.getByRole("button", { name: "Save" }).isEnabled()).toBe(true);
  await refreshData(40);
  await page.keyboard.press("Space");
  expect(await field("staffed").evaluate((box) => box === document.activeElement)).toBe(true);
  expect(await field("staffed").isChecked()).toBe(false);
  await page.keyboard.press("Space");
  await page
    .locator("honua-editor")
    .evaluate((editor) => (editor as HonuaEditorElement).setFieldValue("staffed", false));
  expect(await field("staffed").isChecked()).toBe(false);
});

it("shows no choice for a place that has none", async () => {
  await field("status").selectOption("closed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(sentProperties).toEqual([{ status: "closed" }]);
  await page.locator("honua-exploration").evaluate((element) => {
    const { context } = element as HonuaExplorationElement;
    context.selectFeature(context.getSnapshot().allFeatures[1]);
  });
  await expect.poll(() => field("name").inputValue()).toBe("Market");
  expect(await field("status").inputValue()).toBe("");
});
