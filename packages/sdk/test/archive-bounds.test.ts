import { type MatchingExtent, createHonua } from "@honua/sdk";
import { describe, expect, it } from "vitest";

const HEADER_BYTES = 127;
const FIRST_BOUND_AT = 102;

function openArchive(bounds: readonly number[]) {
  const header = new DataView(new ArrayBuffer(HEADER_BYTES));
  for (const [at, letter] of [..."PMTiles"].entries()) header.setUint8(at, letter.charCodeAt(0));
  header.setUint8(7, 3);
  for (const [side, degrees] of bounds.entries()) header.setInt32(FIRST_BOUND_AT + side * 4, degrees * 1e7, true);
  const honua = createHonua({ fetch: async () => new Response(header.buffer) });
  return honua.open("https://files.test/city.pmtiles");
}

describe("the area of a tile archive", () => {
  it("is not known when its header has only zeros for it", async () => {
    const source = await openArchive([0, 0, 0, 0]);
    const { bbox, pmtiles } = await source.inspect();
    expect(bbox).toBeUndefined();
    expect(pmtiles?.bounds).toBeUndefined();
    expect(await source.extent()).toBeNull();
  });

  it("is the one of its header, also when that touches zero", async () => {
    const source = await openArchive([0, 0, 10, 20]);
    const area: MatchingExtent | null = await source.extent();
    expect(area).toEqual([0, 0, 10, 20]);
    expect((await source.inspect()).bbox).toEqual([0, 0, 10, 20]);
  });
});
