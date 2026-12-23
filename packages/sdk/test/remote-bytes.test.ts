import { createHonua } from "@honua/sdk";
import { expect, it } from "vitest";
import { clientTransport } from "../src/http.js";
import { openRemoteBytes, readAll, readSpans } from "../src/remote-bytes.js";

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
  expect(ranges).toEqual(["bytes=0-16383", "bytes=40000-41009", "bytes=90000-"]);
});

it("reads the rest of a file once, also when the server hides its size", async () => {
  const { file, ranges } = await openWith((first, end) => new Response(CONTENT.slice(first, end), { status: 206 }));
  expect(await readAll(file)).toEqual(CONTENT);
  expect(ranges).toEqual(["bytes=0-16383", "bytes=16384-"]);
});

it("uses the whole file when the server sends it", async () => {
  const { file, ranges } = await openWith(() => new Response(CONTENT));
  expect(await file.read({ start: 50_000, end: 50_010 })).toEqual(CONTENT.slice(50_000, 50_010));
  expect(await readAll(file)).toEqual(CONTENT);
  expect(ranges).toHaveLength(1);
});

it("refuses a part that is shorter than the one it asked for", async () => {
  const { file } = await openWith((first, end) => partOf(first, first ? end - 1 : end));
  await expect(file.read({ start: 20_000, end: 20_010 })).rejects.toThrow("9 of the 10 bytes");
});

it("reads a file that ends with the first part, when the server hides its size", async () => {
  const { file } = await openWith((first, end) =>
    first ? new Response(null, { status: 416 }) : new Response(CONTENT.slice(first, end), { status: 206 }),
  );
  expect(await readAll(file)).toEqual(CONTENT.slice(0, 16_384));
});
