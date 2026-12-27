// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import { defineHonuaElements } from "../src/elements/register.js";

function mountTableElement() {
  defineHonuaElements();
  const ctx = createExplorationContext({
    features: [
      { type: "Feature", id: "1", geometry: null, properties: { name: "Alpha" } },
      { type: "Feature", id: "2", geometry: null, properties: { name: "Beta" } },
    ],
    fields: [
      { name: "name", type: "string" },
      { name: "toString", type: "string" },
    ],
  });
  const el = document.createElement("honua-feature-table");
  el.setAttribute("fields", "name,toString");
  el.setAttribute("sort-by", "toString");
  (el as unknown as { context: typeof ctx }).context = ctx;
  return {
    el,
    cleanup: () => {
      el.remove();
      ctx.dispose();
    },
  };
}

function mountTable() {
  const mounted = mountTableElement();
  document.body.appendChild(mounted.el);
  return mounted;
}

function mountVirtualTable() {
  const mounted = mountTableElement();
  mounted.el.setAttribute("virtual", "true");
  document.body.appendChild(mounted.el);
  return mounted;
}

it("does not leak Object.prototype members into feature table cells or sorting", () => {
  const { el, cleanup } = mountTable();
  try {
    const cells = Array.from(el.querySelectorAll("tbody td")).map((td) => td.textContent);
    expect(cells).toEqual(["Alpha", "—", "Beta", "—"]);
  } finally {
    cleanup();
  }
});

it("does not leak Object.prototype members into virtual feature table cells or sorting", async () => {
  const { el, cleanup } = mountVirtualTable();
  try {
    await vi.waitFor(() => {
      const cells = Array.from(el.querySelectorAll("tbody tr[data-row-id] td")).map((td) => td.textContent);
      expect(cells).toEqual(["Alpha", "—", "Beta", "—"]);
    });
  } finally {
    cleanup();
  }
});
