import { expect, it } from "vitest";
import { createRouteCheck, findAddresses, readRoutes } from "../../../scripts/lib/server-routes.mjs";

const REGISTRY = `
  new("GET", "/api/v1/admin/services"),
  new("GET", "/api/v1/exports/{exportId}/{version}/{fileName}"),
  new("GET", "/odata"),
  new("GET", "/rest/services/{serviceId}/FeatureServer"),
  new("POST", "/rest/services/{serviceId}/FeatureServer/{layerId}/query", true),
  new(Grpc, "geospatial.v1.FeatureService/QueryFeatures"),
`;
const isOnServer = createRouteCheck(readRoutes(REGISTRY));
const addressesIn = (code: string) => findAddresses("module.ts", code).map(({ address }) => address);
const unknownIn = (code: string) => addressesIn(code).filter((address) => !isOnServer(address));

it.each([
  ['transport.json("/api/v1/admin/services")', "/api/v1/admin/services"],
  ["transport.json(`/api/v1/exports/${id}/${version}/collection.json`)", "/api/v1/exports/{}/{}/collection.json"],
  ['const base = options.basePath ?? "/odata";', "/odata"],
  ["const service = `${base}/services/${id}/FeatureServer`;", "/services/{}/FeatureServer"],
  ['operationUrl(base, isLayer ? "query" : "")', "/query"],
  ["transport.resolveUrl(`rest/services/${id}/FeatureServer`)", "/rest/services/{}/FeatureServer"],
  ["send(`${root}/geospatial.v1.FeatureService/QueryFeatures`)", "/geospatial.v1.FeatureService/QueryFeatures"],
])("recognises the address in %s", (code, address) => {
  expect(addressesIn(code)).toEqual([address]);
  expect(unknownIn(code)).toEqual([]);
});

it.each([
  ['transport.json("/api/v1/geocode")', "/api/v1/geocode"],
  ["transport.json(`/api/v1/geocode?q=${text}`)", "/api/v1/geocode"],
  ['transport.json("api/v1/route", { method: "POST" })', "/api/v1/route"],
  ['const DEFAULT_ENDPOINT = "/api/v1/nl/translate";', "/api/v1/nl/translate"],
  ['transport.json("/api/v1/admin")', "/api/v1/admin"],
  ['operationPath(base, "stream")', "/stream"],
  ["transport.resolveUrl(`layers/${service}/${layer}`)", "/layers/{}/{}"],
])("reports the invented address in %s", (code, address) => {
  expect(unknownIn(code)).toEqual([address]);
});

it.each([
  'import { open } from "/open";',
  'if (path.endsWith("/style.json")) open(path);',
  "const isSorting = new RegExp(`/conf/sorting$|${EXTENSIONS}`);",
  'const label = "metres/second";',
  'const html = "</div>";',
  "// transport.json('/api/v1/geocode')",
])("takes no address from %s", (code) => {
  expect(addressesIn(code)).toEqual([]);
});

it("says where an address is written", () => {
  expect(findAddresses("module.ts", '\n\nget("/odata");')).toEqual([{ address: "/odata", line: 3 }]);
});
