import { describe, expect, it } from "vitest";
import { HonuaTileContractError, normalizeQueryTileKey, parseQueryTileJson } from "../src/contract/tiles.js";
import { HonuaCapabilitiesXmlError, parseCapabilitiesXml } from "../src/core/capabilities-xml.js";
import { serializeHonuaError } from "../src/core/error-envelope.js";
import { isHonuaError } from "../src/core/errors.js";
import { HonuaWfsCapabilitiesParseError, parseWfsCapabilities } from "../src/core/wfs-capabilities.js";

describe("Typed errors on XML and tile contract hotspots", () => {
  it("throws HonuaTileContractError passing isHonuaError() while preserving exact error messages", () => {
    expect(() => normalizeQueryTileKey({ z: -1, x: 0, y: 0 })).toThrow(HonuaTileContractError);
    try {
      normalizeQueryTileKey({ z: -1, x: 0, y: 0 });
    } catch (error) {
      expect(error).toBeInstanceOf(HonuaTileContractError);
      expect(isHonuaError(error)).toBe(true);
      expect((error as Error).message).toBe("tile z must be >= 0");
      expect(serializeHonuaError(error as HonuaTileContractError)).toMatchObject({
        name: "HonuaTileContractError",
        code: "core.tile-contract.invalid",
        domain: "core",
        category: "validation",
        retryable: false,
      });
    }

    expect(() => parseQueryTileJson({ tilejson: "2.2.0", tiles: [] })).toThrow(
      'query tile TileJSON response must include tilejson: "3.0.0"',
    );
  });

  it("throws HonuaCapabilitiesXmlError on malformed or XXE capabilities XML", () => {
    expect(() => parseCapabilitiesXml("", "WMS")).toThrow(HonuaCapabilitiesXmlError);
    expect(() => parseCapabilitiesXml("<!DOCTYPE foo><WMS_Capabilities/>", "WMS")).toThrow(
      "WMS Capabilities rejects DOCTYPE and ENTITY declarations",
    );

    try {
      parseCapabilitiesXml("<WMS_Capabilities><!-- unterminated", "WMS");
    } catch (error) {
      expect(error).toBeInstanceOf(HonuaCapabilitiesXmlError);
      expect(isHonuaError(error)).toBe(true);
      expect((error as Error).message).toBe("WMS Capabilities contains an unterminated comment");
      expect(serializeHonuaError(error as HonuaCapabilitiesXmlError)).toMatchObject({
        name: "HonuaCapabilitiesXmlError",
        code: "core.capabilities-xml.parse",
        category: "protocol",
      });
    }
  });

  it("throws HonuaWfsCapabilitiesParseError on malformed or wrong-root WFS XML", () => {
    expect(() => parseWfsCapabilities("")).toThrow(HonuaWfsCapabilitiesParseError);
    expect(() => parseWfsCapabilities("<NotWfs/>")).toThrow(
      "WFS GetCapabilities: expected <WFS_Capabilities>, got <NotWfs>",
    );

    try {
      parseWfsCapabilities("<!ENTITY xxe SYSTEM 'file:///etc/passwd'><WFS_Capabilities/>");
    } catch (error) {
      expect(error).toBeInstanceOf(HonuaWfsCapabilitiesParseError);
      expect(isHonuaError(error)).toBe(true);
      expect((error as Error).message).toBe("WFS XML parser: DOCTYPE / ENTITY declarations are rejected");
      expect(serializeHonuaError(error as HonuaWfsCapabilitiesParseError)).toMatchObject({
        name: "HonuaWfsCapabilitiesParseError",
        code: "core.wfs-capabilities-parse",
        category: "protocol",
      });
    }
  });
});
