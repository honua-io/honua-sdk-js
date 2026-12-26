import { describe, expect, it } from "vitest";
import { HonuaValidationError } from "../src/errors.js";
import { detectProtocol } from "../src/open.js";

describe("detectProtocol error guidance", () => {
  it("guides callers to append a layer ID for GeoServices service root URLs", () => {
    expect(() => detectProtocol("http://localhost:8080/rest/services/Parcels/FeatureServer")).toThrow(
      HonuaValidationError,
    );
    expect(() => detectProtocol("http://localhost:8080/rest/services/Parcels/FeatureServer/")).toThrow(
      'Unknown protocol for "http://localhost:8080/rest/services/Parcels/FeatureServer" (needs /<id>; ?f=json lists layers)',
    );
    expect(() => detectProtocol("http://localhost:8080/rest/services/Parcels/MapServer?f=json")).toThrow(
      'Unknown protocol for "http://localhost:8080/rest/services/Parcels/MapServer" (needs /<id>; ?f=json lists layers)',
    );
  });

  it("preserves URL casing in generic unrecognized-source errors", () => {
    expect(() => detectProtocol("http://localhost:8080/CustomEndpoint/MyData")).toThrow(
      'Unknown protocol for "http://localhost:8080/CustomEndpoint/MyData"',
    );
  });
});
