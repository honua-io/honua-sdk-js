import { HonuaHttpError, HonuaValidationError, createHonua } from "@honua/sdk";
import { openZarrStore, readZarrChunk } from "@honua/sdk/zarr";
import { describe, expect, it } from "vitest";

const ARRAY = {
  zarr_format: 2,
  shape: [4],
  chunks: [2],
  dtype: "<f4",
  fill_value: -1,
  order: "C",
  compressor: null,
  filters: null,
};
const THREE_CHUNKS = { ...ARRAY, shape: [6] };
const STORE = "https://data.example.org/a.zarr";

/** A store of these files. It answers for the others with `missing`. */
function serve(files: Readonly<Record<string, object | Uint8Array>>, missing = 404) {
  const requested: string[] = [];
  const uncached: string[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (input, init) => {
      const address = new URL(String(input));
      requested.push(address.href);
      if (init?.cache === "no-store") uncached.push(address.pathname);
      const file = files[address.pathname.replace("/a.zarr/", "")];
      if (!file) return new Response("", { status: missing });
      if (file instanceof Response) return file.clone();
      return file instanceof Uint8Array ? new Response(Uint8Array.from(file)) : Response.json(file);
    },
  });
  return { client, requested, uncached };
}

describe("a store with a signed address", () => {
  it.each([`${STORE}?sig=abc`, `${STORE}/?sig=abc`, `${STORE}/.zarray?sig=abc`])(
    "signs each file: %s",
    async (address) => {
      const { client, requested } = serve({ ".zarray": ARRAY, "0": Uint8Array.of(1) });
      const store = await openZarrStore(client, address);
      await store.readChunk("", [0]);
      const files = ["zarr.json", ".zmetadata", ".zarray", "0"];
      expect(requested).toEqual(files.map((file) => `${STORE}/${file}?sig=abc`));
    },
  );

  it("signs a chunk that is read without opening the store", async () => {
    const { client, requested } = serve({ "wind/0.1": Uint8Array.of(1) });
    await readZarrChunk(client, `${STORE}?sig=abc`, { arrayPath: "wind", coords: [0, 1] });
    expect(requested).toEqual([`${STORE}/wind/0.1?sig=abc`]);
  });

  it("keeps the signature out of the error when there is no store", async () => {
    const error = await openZarrStore(serve({}).client, `${STORE}?sig=abc`).catch((reason) => reason);
    expect(error).toBeInstanceOf(HonuaValidationError);
    expect(error.message).toContain(STORE);
    expect(error.message).not.toContain("sig=abc");
  });
});

describe("a server that answers 403 for a file that does not exist", () => {
  it("opens an older store", async () => {
    expect((await openZarrStore(serve({ ".zarray": ARRAY }, 403).client, STORE)).format).toBe(2);
  });

  it("reports the refusal when it refuses every file", async () => {
    await expect(openZarrStore(serve({}, 403).client, STORE)).rejects.toMatchObject({ status: 403 });
  });
});

describe("a chunk that the store leaves out", () => {
  it("is null inside the array", async () => {
    const { client } = serve({ ".zarray": ARRAY, "0": Uint8Array.of(1, 2) });
    const store = await openZarrStore(client, STORE);
    expect(await store.readChunk("", [0])).toEqual(Uint8Array.of(1, 2));
    expect(await store.readChunk("", [1])).toBeNull();
  });

  it.each([
    ["outside the array", "", [2]],
    ["with the wrong number of coordinates", "", [0, 0]],
    ["of an array that the store does not list", "wind", [0]],
  ])("is an error %s", async (_name, path, coords) => {
    const store = await openZarrStore(serve({ ".zarray": ARRAY }).client, STORE);
    await expect(store.readChunk(path, coords)).rejects.toThrow(HonuaHttpError);
  });
});

describe("a chunk that the storage answers with 403", () => {
  it("is null where every missing file gets that answer", async () => {
    const { client, requested } = serve({ ".zarray": THREE_CHUNKS, "0": Uint8Array.of(1) }, 403);
    const store = await openZarrStore(client, STORE);
    await store.readChunk("", [0]);
    expect([await store.readChunk("", [1]), await store.readChunk("", [2])]).toEqual([null, null]);
    expect(requested.filter((address) => address.includes("absent"))).toHaveLength(1);
  });

  it("is an error when only the metadata of the array can be read", async () => {
    const files = {
      ".zmetadata": { metadata: { "open/.zarray": ARRAY, "closed/.zarray": ARRAY } },
      "open/0": Uint8Array.of(1),
    };
    const store = await openZarrStore(serve(files, 403).client, STORE);
    await store.readChunk("open", [0]);
    await expect(store.readChunk("closed", [0])).rejects.toMatchObject({ status: 403 });
  });

  it("is an error when the storage refuses the chunk alone", async () => {
    const { client } = serve({ ".zarray": ARRAY, "0": Uint8Array.of(1), "1": new Response("", { status: 403 }) });
    const store = await openZarrStore(client, STORE);
    await store.readChunk("", [0]);
    await expect(store.readChunk("", [1])).rejects.toMatchObject({ status: 403 });
  });

  it("is an error once the sign-in has ended", async () => {
    const files: Record<string, object> = { ".zarray": THREE_CHUNKS, "0": Uint8Array.of(1) };
    const { client, uncached } = serve(files, 403);
    const store = await openZarrStore(client, STORE);
    await store.readChunk("", [0]);
    expect(await store.readChunk("", [1])).toBeNull();
    expect(uncached.at(-1)).toMatch(/\/\.zarray$/);
    files[".zarray"] = new Response("", { status: 403 });
    await expect(store.readChunk("", [2])).rejects.toMatchObject({ status: 403 });
  });
});
