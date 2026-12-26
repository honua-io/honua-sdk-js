import { HonuaError, HonuaValidationError, createHonua } from "@honua/sdk";
import { describe, expect, it } from "vitest";
import { limitCall } from "../src/call-limit.js";
import { createFlatGeobufSource } from "../src/cloud-native/flatgeobuf.js";
import { createCogSource } from "../src/cog-source.js";
import { INDETERMINATE_EDIT, wasNotApplied } from "../src/edit-receipts.js";
import { parseRetryAfterMs } from "../src/errors.js";
import { createGeoParquetSource } from "../src/geoparquet.js";
import { createHttpTransport } from "../src/http.js";
import { createPMTilesSource } from "../src/pmtiles.js";
import { redactText, redactUrl } from "../src/redaction.js";

const SECRET = "s3cr3tTokenValue987654321";

describe("deep audit PR1 — redaction, retry-after, timeout, source IDs, and edit errors", () => {
  it("returns undefined for empty or whitespace-only Retry-After headers", () => {
    expect(parseRetryAfterMs("")).toBeUndefined();
    expect(parseRetryAfterMs("   ")).toBeUndefined();
    expect(parseRetryAfterMs("\t\n")).toBeUndefined();
    expect(parseRetryAfterMs("0")).toBe(0);
    expect(parseRetryAfterMs("2")).toBe(2000);
  });

  it("does not overflow setTimeout for huge or infinite timeoutMs values", async () => {
    for (const timeoutMs of [Number.POSITIVE_INFINITY, 10_000_000_000]) {
      const limit = limitCall(timeoutMs, undefined, { url: "https://example.com", method: "GET" });
      try {
        const result = await limit.race(new Promise<string>((resolve) => setTimeout(() => resolve("ok"), 30)));
        expect(result).toBe("ok");
      } finally {
        limit.release(false);
      }
    }
  });

  it("redacts percent-encoded Authorization credentials and empty-password URL userinfo", () => {
    expect(redactText(`Authorization: Bearer eyJhbGciOi${SECRET}%2Etail_part_123`)).not.toContain("tail_part_123");
    expect(redactText(`Authorization: Bearer eyJhbGciOi${SECRET}%2Etail_part_123`)).not.toContain(SECRET);
    expect(redactText(`https://${SECRET}:@gis.example.com/layer`)).not.toContain(SECRET);
    expect(redactUrl(`https://${SECRET}:@gis.example.com/layer`)).not.toContain(SECRET);
    expect(redactText(`https://:${SECRET}@gis.example.com/layer`)).not.toContain(SECRET);
  });

  it("strips query strings and fragments from derived cloud-native source IDs", () => {
    const transport = createHttpTransport();
    const cases = [
      createPMTilesSource(`https://cdn.example.com/tiles/world.pmtiles?token=${SECRET}#v1`, transport),
      createCogSource(`https://cdn.example.com/rasters/dem.tif?token=${SECRET}#band1`, transport),
      createFlatGeobufSource(`https://cdn.example.com/vec/roads.fgb?token=${SECRET}#layer`, transport, {}),
      createGeoParquetSource(`https://cdn.example.com/vec/parcels.parquet?sig=a.b&token=${SECRET}#part`, transport),
    ];
    for (const source of cases) {
      expect(source.id).not.toContain(SECRET);
      expect(source.id).not.toContain("?");
      expect(source.id).not.toContain("#");
    }
    expect(cases.map((s) => s.id)).toEqual(["world", "dem", "roads", "parcels"]);
  });

  it("does not treat statusless reply errors or indeterminate errors as unapplied", () => {
    const tooLarge = new HonuaError("too large", { code: "honua.reply.too_large" });
    const unreadable = new HonuaError("bad json", { code: "honua.reply.unreadable" });
    const indeterminate = new HonuaValidationError("unknown", { code: INDETERMINATE_EDIT });
    const badInput = new HonuaValidationError("invalid geometry");
    const clientRefused = new HonuaError("bad request", { status: 400 });
    const authError = new HonuaError("insecure", { kind: "auth", code: "honua.auth.insecure_http" });

    expect(wasNotApplied(tooLarge)).toBe(false);
    expect(wasNotApplied(unreadable)).toBe(false);
    expect(wasNotApplied(indeterminate)).toBe(false);
    expect(wasNotApplied(badInput)).toBe(true);
    expect(wasNotApplied(clientRefused)).toBe(true);
    expect(wasNotApplied(authError)).toBe(true);
    // Keep createHonua imported check unused-free: ensure client creation rejects invalid maxReplyBytes.
    expect(() => createHonua({ maxReplyBytes: 0 })).toThrow();
  });
});
