import { expect, it } from "vitest";
import { headerCrs, headerExtent } from "../src/cloud-native/flatgeobuf-header.js";
import type { FlatGeobufHeader } from "../src/cloud-native/types.js";

const crsOf = (crs: FlatGeobufHeader["crs"]) => headerCrs({ crs } as FlatGeobufHeader, "places");

it.each([
  [null, null],
  [{ code: 4326 }, "OGC:CRS84"],
  [{ org: "EPSG", code: 32604 }, "EPSG:32604"],
  [{ org: "OGC", code: 0, code_string: "CRS84" }, "OGC:CRS84"],
  [{ org: "OGC", code: 0, wkt: 'GEOGCRS["WGS 84",CS[ellipsoidal,2],ID["OGC","CRS84"]]' }, "OGC:CRS84"],
  [{ wkt: 'PROJCRS["UTM",UNIT["metre",1],ID["EPSG",32604],REMARK["zone 4"]]' }, "EPSG:32604"],
  [{ wkt: 'PROJCS["UTM",UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","32604"]]' }, "EPSG:32604"],
])("reads the coordinate system %j", (crs, name) => {
  expect(crsOf(crs)).toBe(name);
});

it("does not take the code of a part for the code of the coordinate system", () => {
  const wkt = 'PROJCRS["local",CS[Cartesian,2],LENGTHUNIT["metre",1,ID["EPSG",9001]]]';
  expect(() => crsOf({ wkt })).toThrow("coordinate system without a code");
});

it("does not take an unset extent for a place", () => {
  const extentOf = (envelope: number[]) => headerExtent({ envelope } as unknown as FlatGeobufHeader);
  expect(extentOf([-157, 20, -155, 22])).toEqual([-157, 20, -155, 22]);
  expect(extentOf([Number.NaN, Number.NaN, Number.NaN, Number.NaN])).toBeUndefined();
});
