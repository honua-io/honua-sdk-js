import { createHonua } from "@honua/sdk";
import { computeRasterStats, registerCogProtocol } from "@honua/sdk/cog";
import { arcLayer, hexbinLayer } from "@honua/sdk/deck";
import { downloadAttachment } from "@honua/sdk/query";
import { describe, expect, it, vi } from "vitest";
import { renderPicture } from "../src/cog-colors.js";

describe("deep audit slice 3 — attachments, deck.gl, and COG edge cases", () => {
  it("sanitizes path traversal, backslashes, CR/LF, and dot names in attachment Content-Disposition", async () => {
    const cases: readonly (readonly [string, string | undefined])[] = [
      ['attachment; filename="../../etc/passwd"', "passwd"],
      ['attachment; filename="C:\\temp\\..\\evil.exe"', "evil.exe"],
      ["attachment; filename*=UTF-8''dir%2F..%2Freport.pdf", "report.pdf"],
      ['attachment; filename=".."', undefined],
      ['attachment; filename="."', undefined],
      ["attachment; filename*=UTF-8''a%0D%0Ab.txt", "ab.txt"],
    ];
    for (const [disposition, expected] of cases) {
      const fetchMock = vi.fn(
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "Content-Type": "application/octet-stream", "Content-Disposition": disposition },
          }),
      );
      const client = createHonua({ baseUrl: "https://example.com", fetch: fetchMock });
      const source = client.layer("roads", 0);
      const downloaded = await downloadAttachment(source, { objectId: 1, attachmentId: 2 });
      expect(downloaded.name).toBe(expected);
    }
  });

  it("ignores inherited Object.prototype keys and booleans in deck.gl layer accessors", () => {
    const skipped: number[] = [];
    const arcs = arcLayer({
      data: [
        { from: [0, 0], to: [1, 1], weight: true },
        { from: [0, 0], to: [1, 1], weight: false },
        { from: [0, 0], to: [1, 1], properties: {} },
      ],
      valueField: "toString",
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
      onRowsSkipped: (n) => skipped.push(n),
    }) as { props: { data: unknown[] } };
    expect(arcs.props.data).toHaveLength(0);
    expect(skipped).toEqual([3]);

    const arcsBool = arcLayer({
      data: [
        { from: [0, 0], to: [1, 1], weight: true },
        { from: [0, 0], to: [1, 1], weight: 5 },
      ],
      valueField: "weight",
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
    }) as { props: { data: unknown[] } };
    expect(arcsBool.props.data).toHaveLength(1);

    const hex = hexbinLayer({
      data: [{ lng: true, lat: false } as never, { lng: -122.4, lat: 37.8 }],
    }) as { props: { data: unknown[] } };
    expect(hex.props.data).toHaveLength(1);
  });

  it("falls back to default bin count when computeRasterStats receives NaN bins", () => {
    const stats = computeRasterStats(new Float32Array([1, 2, 3, 4]), { bins: Number.NaN });
    expect(stats.validCount).toBe(4);
    expect(stats.histogram.length).toBe(16);
  });

  it("rejects malformed percent-encoding and overflowing zoom in COG tile URLs with HonuaValidationError", async () => {
    let handler: ((params: { url: string }) => Promise<unknown>) | undefined;
    const client = createHonua({ baseUrl: "https://example.com", fetch: vi.fn() });
    const mockDriver = { fromCustomClient: vi.fn() };
    const unregister = await registerCogProtocol(
      client,
      {
        addProtocol: (_p, h) => {
          handler = h;
        },
        removeProtocol: vi.fn(),
      },
      { driver: mockDriver },
    );
    try {
      await expect(handler!({ url: "cog://https://example.com/100%.tif/0/0/0" })).rejects.toMatchObject({
        name: "HonuaValidationError",
      });
      await expect(handler!({ url: "cog://https://example.com/dem.tif/1024/0/0" })).rejects.toMatchObject({
        name: "HonuaValidationError",
      });
    } finally {
      unregister();
    }
  });

  it("renders negative signed palette indices as transparent instead of black", () => {
    const rgba = renderPicture(
      { bands: [new Int8Array([-1, 0])] },
      {
        model: "palette",
        isInverted: false,
        isDecimal: false,
        isDrawnAsStored: true,
        palette: new Uint8Array([255, 0, 0]),
      },
      { width: 2, height: 1 },
    );
    expect(Array.from(rgba)).toEqual([0, 0, 0, 0, 255, 0, 0, 255]);
  });
});
