import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const CLI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../scripts/verify-api-semver.mjs");

import { loadStableEntryFiles } from "../../scripts/lib/api-semver-base.mjs";
import {
  compareDeclarationSurfaces,
  compareStableApiSurfaces,
  inspectDeclarationSurface,
  resolveBreakingOptIn,
} from "../../scripts/lib/api-semver.mjs";

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honua-api-semver-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeDtsFixture(dir, filename, content) {
  const filePath = path.join(dir, filename);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return [{ subpath: "@honua/sdk-js", typesLabel: filename, typesPath: filePath }];
}

const BASELINE_REPORT = {
  stableEntrypoints: [
    {
      subpath: "@honua/sdk-js",
      types: "dist/src/index.d.ts",
      exportCount: 3,
      exports: ["HonuaClient — class", "connect — function", "Query — interface"],
    },
    {
      subpath: "@honua/sdk-js/map",
      types: "dist/src/map/index.d.ts",
      exportCount: 1,
      exports: ["mountSource — function"],
    },
  ],
};

test("passes on identical or additive stable surfaces", () => {
  const additive = {
    stableEntrypoints: [
      {
        subpath: "@honua/sdk-js",
        types: "dist/src/index.d.ts",
        exportCount: 4,
        exports: ["HonuaClient — class", "connect — function", "Query — interface", "newHelper — function"],
      },
      {
        subpath: "@honua/sdk-js/map",
        types: "dist/src/map/index.d.ts",
        exportCount: 1,
        exports: ["mountSource — function"],
      },
      {
        subpath: "@honua/sdk-js/new-stable",
        types: "dist/src/new-stable/index.d.ts",
        exportCount: 1,
        exports: ["createThing — function"],
      },
    ],
  };

  assert.deepEqual(compareStableApiSurfaces(BASELINE_REPORT, BASELINE_REPORT), []);
  assert.deepEqual(compareStableApiSurfaces(BASELINE_REPORT, additive), []);
});

test("fails on removed stable entrypoint", () => {
  const removed = { stableEntrypoints: [BASELINE_REPORT.stableEntrypoints[0]] };
  const findings = compareStableApiSurfaces(BASELINE_REPORT, removed);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, "removed-entrypoint");
  assert.equal(findings[0].subpath, "@honua/sdk-js/map");
});

test("fails on removed or renamed stable export", () => {
  const renamed = {
    stableEntrypoints: [
      {
        ...BASELINE_REPORT.stableEntrypoints[0],
        exports: ["HonuaClient — class", "connectV2 — function", "Query — interface"],
      },
      BASELINE_REPORT.stableEntrypoints[1],
    ],
  };
  const findings = compareStableApiSurfaces(BASELINE_REPORT, renamed);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, "removed-export");
  assert.equal(findings[0].symbol, "connect");
});

test("fails on declaration kind change for a stable export", () => {
  const kindChanged = {
    stableEntrypoints: [
      {
        ...BASELINE_REPORT.stableEntrypoints[0],
        exports: ["HonuaClient — interface", "connect — function", "Query — interface"],
      },
      BASELINE_REPORT.stableEntrypoints[1],
    ],
  };
  const findings = compareStableApiSurfaces(BASELINE_REPORT, kindChanged);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, "changed-export-kind");
  assert.equal(findings[0].symbol, "HonuaClient");
});

test("allows additive optional function parameters and optional interface fields in .d.ts", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeDtsFixture(
    dir,
    "base/index.d.ts",
    `export declare function query(url: string): Promise<void>;
export interface QueryOptions { readonly where?: string; }
export declare enum Mode { Fast = "fast" }
`,
  );
  const curEntries = writeDtsFixture(
    dir,
    "cur/index.d.ts",
    `export declare function query(url: string, timeoutMs?: number): Promise<void>;
export interface QueryOptions { readonly where?: string; readonly limit?: number; }
export declare enum Mode { Fast = "fast", Safe = "safe" }
`,
  );
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  assert.deepEqual(compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath), []);
});

test("detects breaking .d.ts signature changes across functions, interfaces, and enums", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeDtsFixture(
    dir,
    "base/index.d.ts",
    `export declare function query(url: string): Promise<void>;
export interface QueryOptions { readonly where?: string; readonly fields?: string[]; }
export declare enum Mode { Fast = "fast", Safe = "safe" }
`,
  );
  const curEntries = writeDtsFixture(
    dir,
    "cur/index.d.ts",
    `export declare function query(url: string, requiredToken: string): Promise<void>;
export interface QueryOptions { readonly where: string; readonly requiredScope: string; }
export declare enum Mode { Fast = "fast" }
`,
  );
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  const codes = compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath).map((f) => f.code);
  assert.deepEqual(codes.sort(), [
    "added-required-interface-member",
    "narrowed-function-signature",
    "removed-enum-member",
    "removed-interface-member",
    "tightened-interface-member",
  ]);
});

test("recognizes explicit breaking opt-in via flag, env, and GitHub PR metadata", (t) => {
  assert.equal(resolveBreakingOptIn({ argv: [], env: {} }).allowed, false);
  assert.equal(resolveBreakingOptIn({ argv: ["--allow-breaking"], env: {} }).allowed, true);
  assert.equal(resolveBreakingOptIn({ argv: [], env: { HONUA_ALLOW_BREAKING_API: "1" } }).allowed, true);

  const dir = makeTempDir(t);
  const titleEvent = path.join(dir, "title-event.json");
  fs.writeFileSync(titleEvent, JSON.stringify({ pull_request: { title: "feat!: drop legacy client", body: "" } }));
  assert.equal(resolveBreakingOptIn({ argv: [], env: { GITHUB_EVENT_PATH: titleEvent } }).allowed, true);

  const bodyEvent = path.join(dir, "body-event.json");
  fs.writeFileSync(
    bodyEvent,
    JSON.stringify({ pull_request: { title: "feat: cleanup", body: "Summary\n\nBREAKING CHANGE: removed foo" } }),
  );
  assert.equal(resolveBreakingOptIn({ argv: [], env: { GITHUB_EVENT_PATH: bodyEvent } }).allowed, true);

  const nonBreakingEvent = path.join(dir, "minor-event.json");
  fs.writeFileSync(
    nonBreakingEvent,
    JSON.stringify({ pull_request: { title: "feat: additive helper", body: "No breaking changes." } }),
  );
  assert.equal(resolveBreakingOptIn({ argv: [], env: { GITHUB_EVENT_PATH: nonBreakingEvent } }).allowed, false);
});

test("CLI blocks breaking snapshot diffs unless --allow-breaking is passed", (t) => {
  const dir = makeTempDir(t);
  const reportPath = path.join(dir, "baseline.json");
  fs.writeFileSync(
    reportPath,
    JSON.stringify({
      stableEntrypoints: [{ subpath: "@honua/sdk-js", exports: ["RemovedSymbolThatDoesNotExist — function"] }],
    }),
  );
  const cleanEnv = { ...process.env };
  delete cleanEnv.GITHUB_EVENT_PATH;
  delete cleanEnv.HONUA_ALLOW_BREAKING_API;
  const blocked = spawnSync(process.execPath, [CLI_PATH, "--baseline-report", reportPath], {
    encoding: "utf8",
    env: cleanEnv,
  });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /removed-export/);

  const allowed = spawnSync(process.execPath, [CLI_PATH, "--baseline-report", reportPath, "--allow-breaking"], {
    encoding: "utf8",
    env: cleanEnv,
  });
  assert.equal(allowed.status, 0);
  assert.match(allowed.stdout, /apiSemver=breaking-allowed/);
});

test("detects parameter narrowing, property type changes, class method removal, and type alias narrowing", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeDtsFixture(
    dir,
    "base/types.d.ts",
    `export declare function parse(input: string | number): string;
export declare function widen(input: string): string | number;
export interface Config { readonly retries: number; }
export declare class Client { query(sql: string): Promise<void>; close(): void; }
export type Mode = "fast" | "safe";
export type Widened = "a";
`,
  );
  const curEntries = writeDtsFixture(
    dir,
    "cur/types.d.ts",
    `export declare function parse(input: string): string;
export declare function widen(input: string | number): string;
export interface Config { readonly retries: string; }
export declare class Client { query(sql: string): Promise<void>; ping(): void; }
export type Mode = "fast";
export type Widened = "a" | "b";
`,
  );
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  const codes = compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath).map((f) => f.code);
  assert.deepEqual(codes.sort(), [
    "incompatible-interface-member-type",
    "incompatible-parameter-type",
    "incompatible-type-alias",
    "removed-class-member",
  ]);
});

test("loads baseline public-surface.json from the extracted baseline root directory", (t) => {
  const dir = makeTempDir(t);
  fs.mkdirSync(path.join(dir, "config"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "@honua/sdk-js", exports: { ".": { types: "./dist/index.d.ts" } } }),
  );
  fs.writeFileSync(
    path.join(dir, "config", "public-surface.json"),
    JSON.stringify({ entrypoints: [{ subpath: ".", tier: "stable" }] }),
  );
  const entries = loadStableEntryFiles(dir);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].subpath, "@honua/sdk-js");
  assert.equal(entries[0].typesPath, path.join(dir, "dist", "index.d.ts"));
});

test("detects class constructor narrowing and distinguishes static from instance members", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeDtsFixture(
    dir,
    "base/cls.d.ts",
    `export declare class Service {
  constructor(url: string | URL);
  static create(): Service;
  create(): void;
}
`,
  );
  const curEntries = writeDtsFixture(
    dir,
    "cur/cls.d.ts",
    `export declare class Service {
  constructor(url: string, requiredKey: string);
  create(): void;
}
`,
  );
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  const codes = compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath).map((f) => f.code);
  assert.deepEqual(codes.sort(), [
    "incompatible-constructor-parameter-type",
    "narrowed-constructor-signature",
    "removed-class-member",
  ]);
});

test("detects removed trailing params, interface method breaks, removed overloads, and object-alias changes", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeDtsFixture(
    dir,
    "base/overloads.d.ts",
    `export declare function fetchItem(id: string, timeoutMs: number): Promise<void>;
export declare function overload(a: string): string;
export declare function overload(a: number): number;
export interface Store { get(key: string): string; }
export type AdditiveAlias = { readonly a: string };
export type BrokenAlias = { readonly a: string; readonly b: number };
`,
  );
  const curEntries = writeDtsFixture(
    dir,
    "cur/overloads.d.ts",
    `export declare function fetchItem(id: string): Promise<void>;
export declare function overload(a: string): string;
export interface Store { get(key: number): string; }
export type AdditiveAlias = { readonly a: string; readonly b?: number };
export type BrokenAlias = { readonly a: string };
`,
  );
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  const codes = compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath).map((f) => f.code);
  assert.deepEqual(codes.sort(), [
    "incompatible-interface-method-parameter-type",
    "narrowed-function-signature",
    "removed-function-overload",
    "removed-interface-member",
  ]);
});

function writeNamedGrpcSnapshot(dir, version, options) {
  fs.mkdirSync(path.join(dir, version), { recursive: true });
  fs.writeFileSync(
    path.join(dir, version, "feature_service_pb.d.ts"),
    `export interface QueryRequest { readonly where?: string;${options.extraField} }
export declare const FeatureService: {
  readonly queryFeatures: { readonly input: QueryRequest };${options.extraRpc}
};
`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(dir, version, "client-grpc.d.ts"),
    `import type { FeatureService } from "./feature_service_pb.js";
export type HonuaGrpcConnectClient = { readonly service: typeof FeatureService };
export interface GrpcWebRuntimeHandles { readonly FeatureService: typeof FeatureService; }
export type HonuaNativeAttachments = { readonly list: (request: { readonly pageSize?: number }) => Promise<void> };
`,
    "utf8",
  );
  return writeDtsFixture(
    dir,
    `${version}/index.d.ts`,
    `import type { GrpcWebRuntimeHandles, HonuaGrpcConnectClient, HonuaNativeAttachments } from "./client-grpc.js";
export declare class HonuaClient {
  readonly attachments: HonuaNativeAttachments;
  protected loadGrpcWebRuntime(): Promise<GrpcWebRuntimeHandles>;
  protected ensureConnectClient(): Promise<HonuaGrpcConnectClient>;
}
`,
  );
}

test("keeps additive gRPC contract regenerations SemVer-clean when client methods use named return types", (t) => {
  const dir = makeTempDir(t);
  const baseEntries = writeNamedGrpcSnapshot(dir, "base-named", { extraRpc: "", extraField: "" });
  const curEntries = writeNamedGrpcSnapshot(dir, "cur-named", {
    extraRpc: "\n  readonly describeVectorTiles: { readonly input: QueryRequest };",
    extraField: " readonly jsonValue?: string;",
  });
  const base = inspectDeclarationSurface(baseEntries);
  const cur = inspectDeclarationSurface(curEntries);
  assert.deepEqual(compareDeclarationSurfaces(base.declarationsByPath, cur.declarationsByPath), []);
});

test("flags inline descriptor-expanded gRPC return types as breaking when an RPC is added", (t) => {
  const dir = makeTempDir(t);
  const baseExpanded = writeDtsFixture(
    dir,
    "base-expanded/index.d.ts",
    `export declare class HonuaClient {
  protected ensureConnectClient(): Promise<{ queryFeatures: { methodKind: "unary" } }>;
}
`,
  );
  const curExpanded = writeDtsFixture(
    dir,
    "cur-expanded/index.d.ts",
    `export declare class HonuaClient {
  protected ensureConnectClient(): Promise<{ queryFeatures: { methodKind: "unary" }; describeVectorTiles: { methodKind: "unary" } }>;
}
`,
  );
  const findings = compareDeclarationSurfaces(
    inspectDeclarationSurface(baseExpanded).declarationsByPath,
    inspectDeclarationSurface(curExpanded).declarationsByPath,
  );
  assert.deepEqual(
    findings.map((finding) => finding.code),
    ["incompatible-method-return-type"],
  );
});
