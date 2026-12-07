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

interface DigestReference {
  path: string;
  schemaPath: string;
  bytes: number;
  sha256: string;
  schemaBytes: number;
  schemaSha256: string;
}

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

function expectDigestBinding(reference: DigestReference): void {
  const targetBytes = readBuffer(reference.path);
  const schemaBytes = readBuffer(reference.schemaPath);
  expect(reference.bytes).toBe(targetBytes.byteLength);
  expect(reference.sha256).toBe(sha256(targetBytes));
  expect(reference.schemaBytes).toBe(schemaBytes.byteLength);
  expect(reference.schemaSha256).toBe(sha256(schemaBytes));
}

describe("samples/dist committed CI selection", () => {
  it("keeps the retired committed CI selection file absent", () => {
    expect(existsSync(path.join(ROOT, "samples/dist/sample-ci-selection.v2.json"))).toBe(false);
  });

  it("passes scripts/sample-contract.mjs check end-to-end", () => {
    const output = execFileSync(process.execPath, [path.join(ROOT, "scripts/sample-contract.mjs"), "check"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(output).toContain("honua.sdk.sample-catalog.v2");
  });
});

function expectRetiredPublicationRejected(projectionPath: string, schemaPath: string, tagKey: string): void {
  const doc = readJson<{ sampleBundles: Record<string, unknown> }>(projectionPath);
  expect(doc.sampleBundles).toBeDefined();
  expect(doc.sampleBundles).not.toHaveProperty("publication");

  const withRetiredPointer = structuredClone(doc);
  withRetiredPointer.sampleBundles.publication = {
    repo: "honua-io/honua-sdk-js",
    [tagKey]: "sample-bundles-{sourceCommit}",
    manifestAsset: "sample-bundles.v2.json",
    bundleAsset: "sample-bundles.tar.gz",
  };
  expect(compileSchema(schemaPath)(withRetiredPointer), `${projectionPath} should reject publication`).toBe(false);
}

describe("samples/dist site projection schemas", () => {
  it("validates committed v2, v3, and v4 site projections against their schemas", () => {
    const cases: Array<[string, string]> = [
      ["samples/dist/honua-site-samples.v2.json", "samples/contract/v2/schemas/site-projection.schema.json"],
      ["samples/dist/honua-site-samples.v3.json", "samples/contract/v2/schemas/site-projection.v3.schema.json"],
      ["samples/dist/honua-site-samples.v4.json", "samples/contract/v2/schemas/site-projection.v4.schema.json"],
    ];
    for (const [projectionPath, schemaPath] of cases) {
      const validate = compileSchema(schemaPath);
      expect(validate(readJson(projectionPath)), `${projectionPath}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  it("drops sampleBundles.publication from v3 and v4 projections and rejects re-introducing it", () => {
    expectRetiredPublicationRejected(
      "samples/dist/honua-site-samples.v3.json",
      "samples/contract/v2/schemas/site-projection.v3.schema.json",
      "releaseTag",
    );
    expectRetiredPublicationRejected(
      "samples/dist/honua-site-samples.v4.json",
      "samples/contract/v2/schemas/site-projection.v4.schema.json",
      "releaseTagTemplate",
    );
  });
});

describe("samples/dist handoff v2 and consumer fixture v4 digest bindings", () => {
  it("binds honua-site-consumer-handoff.v2 to the updated v3 projection and schema", () => {
    const handoff = readJson<{ inputs: { siteProjection: DigestReference } }>(
      "samples/dist/honua-site-consumer-handoff.v2.json",
    );
    const validateHandoff = compileSchema("samples/contract/v2/schemas/site-consumer-handoff.v2.schema.json");
    expect(validateHandoff(handoff), JSON.stringify(validateHandoff.errors)).toBe(true);
    expectDigestBinding(handoff.inputs.siteProjection);
  });

  it("binds honua-site-consumer.v4 to honua-site-consumer-handoff.v2", () => {
    const fixture = readJson<{ input: DigestReference }>(
      "samples/contract/v2/consumer-fixtures/honua-site-consumer.v4.json",
    );
    const validateFixture = compileSchema("samples/contract/v2/schemas/site-consumer-fixture.v4.schema.json");
    expect(validateFixture(fixture), JSON.stringify(validateFixture.errors)).toBe(true);
    expect(fixture.input.path).toBe("samples/dist/honua-site-consumer-handoff.v2.json");
    expectDigestBinding(fixture.input);
  });
});
