import { HonuaHttpError, filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
import { describe, expect, it } from "vitest";
import { grpcRefusal, openGrpcLayer } from "./support/grpc-server.js";

const MAXIMUM = 2;
const TOTAL = 5;

/** A layer of five rows whose server gives at most two of them in one reply. */
const openLimitedLayer = () =>
  openGrpcLayer(
    ({ resultOffsetLong, resultRecordCountLong }) => {
      if (resultRecordCountLong > MAXIMUM) return grpcRefusal(3, "resultRecordCount cannot exceed 2");
      const [start, size] = [Number(resultOffsetLong), Number(resultRecordCountLong) || MAXIMUM];
      const ids = Array.from({ length: TOTAL }, (_, i) => i + 1).slice(start, start + size);
      return { features: ids.map((id) => ({ id: BigInt(id) })), exceededTransferLimit: start + size < TOTAL };
    },
    { maxRecordCount: MAXIMUM },
  );

describe("a page size above the server's maximum", () => {
  it("still reads every row, and asks for the maximum once", async () => {
    const { source, requests, descriptions } = openLimitedLayer();
    const { features, truncated } = await queryAll(source, { limit: 100 });
    expect(features.map(({ id }) => id)).toEqual([1, 2, 3, 4, 5]);
    expect(truncated).toBe(false);
    expect(descriptions).toEqual(["https://grpc.test/rest/services/parks/FeatureServer/0?f=json"]);
    expect(requests.map(({ resultRecordCountLong }) => Number(resultRecordCountLong))).toEqual([100, 2, 2, 2]);
  });

  it("says that a page holds fewer rows than were asked for", async () => {
    const page = await openLimitedLayer().source.query({ limit: 3 });
    expect(page).toMatchObject({ truncated: true, nextOffset: 2 });
  });

  it("keeps a refusal that has another cause", async () => {
    const { source } = openGrpcLayer(() => grpcRefusal(3, "No such field"), { maxRecordCount: MAXIMUM });
    await expect(source.query({ limit: 1 })).rejects.toThrow("No such field");
  });

  it("is not looked for where the layer names no maximum", async () => {
    const { source, requests } = openGrpcLayer(() => grpcRefusal(3, "No such field"), { maxRecordCount: 0 });
    await expect(source.query({ limit: 1 })).rejects.toThrow("No such field");
    expect(requests).toHaveLength(1);
  });
});

describe("a count", () => {
  it("covers every matching row, whatever page size the query asks for", async () => {
    const { source, requests } = openGrpcLayer(({ returnCountOnly, resultRecordCountLong }) => ({
      count: returnCountOnly ? BigInt(Math.min(TOTAL, Number(resultRecordCountLong) || TOTAL)) : 0n,
    }));
    expect(await source.count({ limit: 2, orderBy: [{ field: "name" }], fields: ["name"] })).toBe(TOTAL);
    expect(requests).toMatchObject([{ resultRecordCountLong: 0n, orderBy: "", outFields: [], returnCountOnly: true }]);
  });
});

describe("an extent", () => {
  it("covers every matching row, whatever page size and order the query asks for", async () => {
    const { source, requests } = openGrpcLayer(({ returnExtentOnly, resultRecordCountLong }) => ({
      extent: returnExtentOnly
        ? { xmin: 1, ymin: 1, xmax: Number(resultRecordCountLong) || TOTAL, ymax: 1 }
        : undefined,
    }));
    expect(await source.extent({ limit: 2, orderBy: [{ field: "name" }], fields: ["name"] })).toEqual([1, 1, TOTAL, 1]);
    expect(requests).toMatchObject([{ resultRecordCountLong: 0n, orderBy: "", outFields: [], returnExtentOnly: true }]);
  });
});

describe("an ordered query with more ids than one request can carry", () => {
  const ids = Array.from({ length: 4_500 }, (_, i) => i + 1);
  const query = { filter: filter.in("objectid", ids), orderBy: [{ field: "name" }] } as const;
  const openIdLayer = () =>
    openGrpcLayer(
      ({ objectIds, returnCountOnly }) => {
        if (objectIds.length > 2_000) return grpcRefusal(3, "Too many object ids");
        if (returnCountOnly) return { count: BigInt(objectIds.length) };
        return { extent: { xmin: Number(objectIds[0]), ymin: 0, xmax: Number(objectIds.at(-1)), ymax: 1 } };
      },
      { objectIdField: "objectid" },
    );

  it("is counted in parts", async () => {
    expect(await openIdLayer().source.count(query)).toBe(ids.length);
  });

  it("is measured in parts", async () => {
    expect(await openIdLayer().source.extent(query)).toEqual([1, 0, ids.length, 1]);
  });
});

describe("a reply that claims success but is not gRPC-Web", () => {
  it.each([
    ["error object", '{"error":{"code":498,"message":"The token has expired"}}', "The token has expired"],
    ["problem document", '{"title":"Gone","status":410,"detail":"The layer was removed"}', "The layer was removed"],
    ["plain text", "Upstream is restarting", "Upstream is restarting"],
  ])("raises what the %s says", async (_kind, body, explanation) => {
    const refusal = openGrpcLayer(() => new Response(body)).source.query();
    await expect(refusal).rejects.toBeInstanceOf(HonuaHttpError);
    await expect(refusal).rejects.toThrow(explanation);
  });
});

it("asks for a box that passes 180 degrees with longitudes that the server takes", async () => {
  const { source, requests } = openGrpcLayer(() => ({ count: 0n }));
  for (const bbox of [[170, -20, 190, -10] as const, [170, -20, -170, -10] as const]) {
    await source.query({ bbox: [...bbox] });
    await source.count({ bbox: [...bbox] });
    await source.extent({ bbox: [...bbox] });
  }
  const areas = requests.map(({ spatialFilter }) => spatialFilter);
  expect(areas).toHaveLength(6);
  expect(areas.slice(0, 3)).toEqual(areas.slice(3));
});
