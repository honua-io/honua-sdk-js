// @vitest-environment jsdom
import { HonuaValidationError } from "@honua/sdk";
import { describe, expect, it, vi } from "vitest";
import { parseDeclarativeFilter } from "../src/cartography.js";
import { defineHonuaElements } from "../src/elements/register.js";

describe("UI review and security fixes", () => {
  it("parses declarative filters linearly without polynomial backtracking", () => {
    // Backtracking over this many characters takes longer than a test may run.
    const spaces = " ".repeat(200_000);
    expect(() => parseDeclarativeFilter(`A=${spaces}`)).toThrow(HonuaValidationError);
    expect(parseDeclarativeFilter(`A=a${spaces}b`)).toEqual({ op: "eq", field: "A", value: `a${spaces}b` });

    expect(parseDeclarativeFilter("status = active; score >= 10")).toEqual({
      op: "and",
      exprs: [
        { op: "eq", field: "status", value: "active" },
        { op: "gte", field: "score", value: 10 },
      ],
    });
    expect(parseDeclarativeFilter("tag = a|b")).toEqual({
      op: "in",
      field: "tag",
      values: ["a", "b"],
    });
  });

  it("recreates the exploration client when endpoint changes on a connected element", async () => {
    defineHonuaElements();
    const requestedUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const parsed = new URL(url);
      requestedUrls.push(url);
      if (parsed.pathname.endsWith("/query")) {
        const label = parsed.origin === "https://server-b.test" ? "from-b" : "from-a";
        return new Response(
          JSON.stringify({
            type: "FeatureCollection",
            features: [
              { type: "Feature", id: label, geometry: { type: "Point", coordinates: [0, 0] }, properties: { label } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ name: "Parcels", fields: [{ name: "label", type: "string" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const el = document.createElement("honua-exploration") as HTMLElement & {
      context: { getSnapshot(): { features: Array<{ id?: string | number }> } };
    };
    try {
      el.setAttribute("endpoint", "https://server-a.test");
      el.setAttribute("source", "parcels/0");
      document.body.appendChild(el);
      await vi.waitFor(() => expect(el.context.getSnapshot().features.map((f) => f.id)).toEqual(["from-a"]), {
        timeout: 5_000,
      });

      expect(requestedUrls.some((u) => new URL(u).origin === "https://server-a.test")).toBe(true);

      requestedUrls.length = 0;
      el.setAttribute("endpoint", "https://server-b.test");
      await vi.waitFor(() => expect(el.context.getSnapshot().features.map((f) => f.id)).toEqual(["from-b"]), {
        timeout: 5_000,
      });

      expect(requestedUrls.some((u) => new URL(u).origin === "https://server-b.test")).toBe(true);
      expect(requestedUrls.some((u) => new URL(u).origin === "https://server-a.test")).toBe(false);
    } finally {
      el.remove();
      globalThis.fetch = origFetch;
    }
  });
});
