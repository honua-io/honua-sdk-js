import { HonuaValidationError, createHonua, filter } from "@honua/sdk";
import { queryODataCollection } from "@honua/sdk/odata";
import { expect, it } from "vitest";

it("encodes bbox, intersects, and attribute filters together in queryODataCollection", async () => {
  const seen: URL[] = [];
  const client = createHonua({
    baseUrl: "https://srv.example",
    fetch: async (input) => {
      seen.push(new URL(String(input)));
      return Response.json({ value: [] });
    },
  });
  await queryODataCollection(client, "Parcels", {
    filter: filter.eq("zone", "R-1"),
    bbox: [-156.5, 20.7, -156.2, 20.9],
    geometryField: "Shape",
  });
  const expr = seen[0].searchParams.get("$filter") ?? "";
  expect(expr).toContain("zone eq 'R-1'");
  expect(expr).toContain("geo.intersects(Shape,geography'SRID=4326;POLYGON((");

  await queryODataCollection(client, "Parcels", {
    intersects: { type: "Point", coordinates: [-156.3, 20.8] },
  });
  expect(seen[1].searchParams.get("$filter")).toBe("geo.intersects(Geometry,geography'SRID=4326;POINT(-156.3 20.8)')");

  await queryODataCollection(client, "Parcels", {
    filter: "a eq 1 or b eq 2",
    bbox: [0, 0, 1, 1],
  });
  expect(seen[2].searchParams.get("$filter")).toMatch(/^\(a eq 1 or b eq 2\) and geo\.intersects\(/);

  const source = await client.open("https://srv.example/odata/Parcels", { protocol: "odata" });
  await source.query({ where: "a eq 1 or b eq 2", bbox: [0, 0, 1, 1] });
  expect(seen[3].searchParams.get("$filter")).toMatch(/^\(\(a eq 1 or b eq 2\)\) and geo\.intersects\(/);
});

it("rejects invalid OData geometryField names to prevent filter injection", async () => {
  const client = createHonua({ baseUrl: "https://srv.example", fetch: async () => Response.json({ value: [] }) });
  await expect(
    queryODataCollection(client, "Parcels", {
      bbox: [0, 0, 1, 1],
      geometryField: "Shape) or (1 eq 1",
    }),
  ).rejects.toBeInstanceOf(HonuaValidationError);
});
