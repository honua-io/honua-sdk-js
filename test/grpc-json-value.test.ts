// Copyright (c) Honua. All rights reserved.
// Licensed under the Apache License, Version 2.0. See LICENSE in the project root.

import { fromJson } from "@bufbuild/protobuf";
import { expect, it } from "vitest";
import { toProtoApplyEditsRequest } from "../src/core/grpc-adapter.js";
import { convertFeature } from "../src/core/grpc-feature-conversion.js";
import { QueryFeaturesResponseSchema } from "../src/gen/geospatial/v1/index.js";

// The geospatial-grpc 1.7.0 conformance fixture feature_json_values_query_response.json.
const contractJsonValues = ['{"a":1,"b":[true,null]}', "[]", '"[]"', "1.10", "false", "null"];
const fixture = fromJson(QueryFeaturesResponseSchema, {
  objectIdFieldName: "id",
  fields: [{ name: "doc", fieldType: "FIELD_TYPE_JSON", nullable: true }],
  features: [
    ...contractJsonValues.map((jsonValue, index) => ({ id: String(index + 1), attributes: { doc: { jsonValue } } })),
    { id: "7", attributes: { doc: { nullValue: "NULL_VALUE" } } },
  ],
});
const ids = { objectIdFieldName: "", globalIdFieldName: "" };

it("reads each contract JSON value as the parsed value", () => {
  const read = fixture.features.map((feature) => convertFeature(feature, ids).attributes.doc);

  expect(read).toEqual([{ a: 1, b: [true, null] }, [], "[]", 1.1, false, null, null]);
});

it("writes JSON values read from the contract back as the same JSON values", () => {
  const read = fixture.features.slice(0, 5).map((feature) => convertFeature(feature, ids));

  const wire = toProtoApplyEditsRequest({
    serviceId: "fixture",
    layerId: 0,
    attributeTypes: { doc: "json" },
    updates: read.map((feature, index) => ({ attributes: { OBJECTID: index + 1, ...feature.attributes } })),
  });

  const written = wire.updates.map((feature) => feature.attributes.doc?.value);
  expect(written.map((value) => value?.case)).toEqual(Array(5).fill("jsonValue"));
  expect(written.map((value) => JSON.parse(String(value?.value)))).toEqual(
    contractJsonValues.slice(0, 5).map((text) => JSON.parse(text)),
  );
});

it("sends objects and arrays as JSON values and undeclared strings as plain strings", () => {
  const wire = toProtoApplyEditsRequest({
    serviceId: "fixture",
    layerId: 0,
    adds: [{ attributes: { doc: { a: [1, 2] }, list: [1, "x"], name: "plain" } }],
  });

  const attributes = wire.adds[0]?.attributes;
  expect(attributes?.doc?.value).toEqual({ case: "jsonValue", value: '{"a":[1,2]}' });
  expect(attributes?.list?.value).toEqual({ case: "jsonValue", value: '[1,"x"]' });
  expect(attributes?.name?.value).toEqual({ case: "stringValue", value: "plain" });
});

it.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["a Map", new Map([["a", 1]])],
  ["a nested non-finite number", { a: [1, Number.NEGATIVE_INFINITY] }],
  ["a nested Date", { at: new Date(0) }],
  ["an array hole", [1, undefined]],
])("refuses %s declared as JSON instead of sending a different value", (_label, value) => {
  expect(() =>
    toProtoApplyEditsRequest({
      serviceId: "fixture",
      layerId: 0,
      attributeTypes: { doc: "json" },
      adds: [{ attributes: { doc: value } }],
    }),
  ).toThrow(/not a JSON value/);
});
