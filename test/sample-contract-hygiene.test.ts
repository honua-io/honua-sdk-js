import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020").default;
const addFormats = require("ajv-formats").default;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readBuffer(relativePath: string): Buffer {
  return readFileSync(path.join(ROOT, relativePath));
}

function readJson<T = Record<string, unknown>>(relativePath: string): T {
  return JSON.parse(readBuffer(relativePath).toString("utf8")) as T;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function compileSchema(relativeSchemaPath: string) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  return ajv.compile(readJson(relativeSchemaPath));
}

describe("samples/dist hygiene and site projection contract", () => {
  it("keeps the retired committed CI selection file absent", () => {
    expect(existsSync(path.join(ROOT, "samples/dist/sample-ci-selection.v2.json"))).toBe(false);
  });

  it("validates committed v2, v3, and v4 site projections against their schemas", () => {
    const cases: Array<[string, string]> = [
      ["samples/dist/honua-site-samples.v2.json", "samples/contract/v2/schemas/site-projection.schema.json"],
      ["samples/dist/honua-site-samples.v3.json", "samples/contract/v2/schemas/site-projection.v3.schema.json"],
      ["samples/dist/honua-site-samples.v4.json", "samples/contract/v2/schemas/site-projection.v4.schema.json"],
    ];
    for (const [projectionPath, schemaPath] of cases) {
      const validate = compileSchema(schemaPath);
      const doc = readJson(projectionPath);
      expect(validate(doc), `${projectionPath}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  it("drops sampleBundles.publication from v3 and v4 projections and rejects re-introducing it", () => {
    const cases: Array<[string, string, string]> = [
      [
        "samples/dist/honua-site-samples.v3.json",
        "samples/contract/v2/schemas/site-projection.v3.schema.json",
        "releaseTag",
      ],
      [
        "samples/dist/honua-site-samples.v4.json",
        "samples/contract/v2/schemas/site-projection.v4.schema.json",
        "releaseTagTemplate",
      ],
    ];
    for (const [projectionPath, schemaPath, tagKey] of cases) {
      const doc = readJson<{ sampleBundles: Record<string, unknown> }>(projectionPath);
      expect(doc.sampleBundles).toBeDefined();
      expect(doc.sampleBundles).not.toHaveProperty("publication");

      const validate = compileSchema(schemaPath);
      const withRetiredPointer = structuredClone(doc);
      withRetiredPointer.sampleBundles.publication = {
        repo: "honua-io/honua-sdk-js",
        [tagKey]: "sample-bundles-{sourceCommit}",
        manifestAsset: "sample-bundles.v2.json",
        bundleAsset: "sample-bundles.tar.gz",
      };
      expect(validate(withRetiredPointer), `${projectionPath} should reject sampleBundles.publication`).toBe(false);
    }
  });

  it("keeps honua-site-consumer-handoff.v2 and honua-site-consumer.v4 digest-bound to updated v3 projection and schema", () => {
    const handoffPath = "samples/dist/honua-site-consumer-handoff.v2.json";
    const handoffBytes = readBuffer(handoffPath);
    const handoff = JSON.parse(handoffBytes.toString("utf8")) as {
      inputs: {
        siteProjection: {
          path: string;
          schemaPath: string;
          bytes: number;
          sha256: string;
          schemaBytes: number;
          schemaSha256: string;
        };
      };
    };

    const validateHandoff = compileSchema("samples/contract/v2/schemas/site-consumer-handoff.v2.schema.json");
    expect(validateHandoff(handoff), JSON.stringify(validateHandoff.errors)).toBe(true);

    const v3Bytes = readBuffer(handoff.inputs.siteProjection.path);
    const v3SchemaBytes = readBuffer(handoff.inputs.siteProjection.schemaPath);
    expect(handoff.inputs.siteProjection.bytes).toBe(v3Bytes.byteLength);
    expect(handoff.inputs.siteProjection.sha256).toBe(sha256(v3Bytes));
    expect(handoff.inputs.siteProjection.schemaBytes).toBe(v3SchemaBytes.byteLength);
    expect(handoff.inputs.siteProjection.schemaSha256).toBe(sha256(v3SchemaBytes));

    const fixturePath = "samples/contract/v2/consumer-fixtures/honua-site-consumer.v4.json";
    const fixture = readJson<{
      input: {
        path: string;
        schemaPath: string;
        bytes: number;
        sha256: string;
        schemaBytes: number;
        schemaSha256: string;
      };
    }>(fixturePath);
    const validateFixture = compileSchema("samples/contract/v2/schemas/site-consumer-fixture.v4.schema.json");
    expect(validateFixture(fixture), JSON.stringify(validateFixture.errors)).toBe(true);

    expect(fixture.input.path).toBe(handoffPath);
    expect(fixture.input.bytes).toBe(handoffBytes.byteLength);
    expect(fixture.input.sha256).toBe(sha256(handoffBytes));
    const handoffSchemaBytes = readBuffer(fixture.input.schemaPath);
    expect(fixture.input.schemaBytes).toBe(handoffSchemaBytes.byteLength);
    expect(fixture.input.schemaSha256).toBe(sha256(handoffSchemaBytes));
  });

  it("passes scripts/sample-contract.mjs check end-to-end", () => {
    const output = execFileSync(process.execPath, [path.join(ROOT, "scripts/sample-contract.mjs"), "check"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(output).toContain("honua.sdk.sample-catalog.v2");
  });
});
