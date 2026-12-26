// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import { defineHonuaElements } from "../src/elements/register.js";

describe("deep audit slice 3 — table prototype key guard", () => {
  it("does not leak Object.prototype members into feature table cells or sorting", () => {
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
    document.body.appendChild(el);
    try {
      const cells = Array.from(el.querySelectorAll("tbody td")).map((td) => td.textContent);
      expect(cells).toEqual(["Alpha", "—", "Beta", "—"]);
    } finally {
      el.remove();
      ctx.dispose();
    }
  });

  it("does not leak Object.prototype members into virtual feature table cells or sorting", async () => {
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
    el.setAttribute("virtual", "true");
    el.setAttribute("fields", "name,toString");
    el.setAttribute("sort-by", "toString");
    (el as unknown as { context: typeof ctx }).context = ctx;
    document.body.appendChild(el);
    try {
      await vi.waitFor(() => {
        const cells = Array.from(el.querySelectorAll("tbody tr[data-row-id] td")).map((td) => td.textContent);
        expect(cells).toEqual(["Alpha", "—", "Beta", "—"]);
      });
    } finally {
      el.remove();
      ctx.dispose();
    }
  });
});
