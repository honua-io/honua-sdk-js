import { createHonua } from "@honua/sdk";
import { expect, it } from "vitest";
import { clientTransport } from "../src/http.js";
import { openRemoteBytes, readSpans } from "../src/remote-bytes.js";

const CONTENT = Uint8Array.from({ length: 100_000 }, (_, i) => i % 251);
type Reply = (first: number, end: number) => Response;

const partOf: Reply = (first, end) =>
  new Response(CONTENT.slice(first, end), {
    status: 206,
    headers: { "content-range": `bytes ${first}-${Math.min(end, CONTENT.length) - 1}/${CONTENT.length}` },
  });

async function openWith(reply: Reply) {
  const ranges: string[] = [];
  const honua = createHonua({
    fetch: async (_url, init) => {
      const range = new Headers(init?.headers).get("range")!;
      ranges.push(range);
      const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(range)!;
      return reply(Number(first), last ? Number(last) + 1 : CONTENT.length);
    },
  });
  const file = await openRemoteBytes({ url: "https://files.test/data.bin", transport: clientTransport(honua) });
  return { file, ranges };
}

it("reads spans that are close together with one request, in the order that was asked for", async () => {
  const { file, ranges } = await openWith(partOf);
  const spans = [{ start: 90_000 }, { start: 40_000, end: 40_010 }, { start: 41_000, end: 41_010 }];
  const parts = await readSpans(file, spans);
  expect(parts.map((part) => [...part])).toEqual(spans.map(({ start, end }) => [...CONTENT.slice(start, end)]));
  expect(ranges).toEqual(["bytes=0-16383", "bytes=40000-41009", "bytes=90000-99999"]);
});

it("reads the rest of a file once", async () => {
  const { file, ranges } = await openWith(partOf);
  expect(await file.readAll()).toEqual(CONTENT);
  expect(ranges).toEqual(["bytes=0-16383", "bytes=16384-99999"]);
});

it.each([4000, CONTENT.length])(
  "reads to the end when the server hides the size and sends up to %i bytes",
  async (cap) => {
    const { file } = await openWith((first, end) =>
      first < CONTENT.length
        ? new Response(CONTENT.slice(first, Math.min(end, first + cap)), { status: 206 })
        : new Response(null, { status: 416 }),
    );
    expect(await file.read({ start: 20_000, end: 25_000 })).toEqual(CONTENT.slice(20_000, 25_000));
    expect(await file.read({ start: 90_000 })).toEqual(CONTENT.slice(90_000));
    expect(await file.readAll()).toEqual(CONTENT);
  },
);

it("uses the whole file when the server sends it", async () => {
  const { file, ranges } = await openWith(() => new Response(CONTENT));
  expect(await file.read({ start: 50_000, end: 50_010 })).toEqual(CONTENT.slice(50_000, 50_010));
  expect(await file.readAll()).toEqual(CONTENT);
  expect(ranges).toHaveLength(1);
});

it("reads on when the server sends less than it was asked for", async () => {
  const { file, ranges } = await openWith((first, end) => partOf(first, Math.min(end, first + 4000)));
  expect(file.isWhole).toBe(false);
  expect(await file.read({ start: 20_000, end: 25_000 })).toEqual(CONTENT.slice(20_000, 25_000));
  expect(await file.readAll()).toEqual(CONTENT);
  expect(ranges.slice(0, 3)).toEqual(["bytes=0-16383", "bytes=20000-24999", "bytes=24000-24999"]);
});

it("refuses a part that is longer than the one it asked for, or empty", async () => {
  const { file } = await openWith((first, end) => partOf(first, first ? end + 1 : end));
  await expect(file.read({ start: 20_000, end: 20_010 })).rejects.toThrow("sent 11 bytes");
  const { file: silent } = await openWith((first, end) => partOf(first, first ? first : end));
  await expect(silent.read({ start: 20_000, end: 20_010 })).rejects.toThrow("sent 0 bytes");
});

it("refuses a part from another place in the file", async () => {
  const { file } = await openWith((first, end) => partOf(first ? 0 : first, first ? end - first : end));
  await expect(file.read({ start: 20_000, end: 20_010 })).rejects.toThrow("from 0, not from 20000");
});
