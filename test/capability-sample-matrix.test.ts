import { copyFile, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  collectQualificationEvidence,
  generateCapabilitySampleMatrix,
  projectLegacyCapabilitySampleMatrix,
  validateCapabilitySampleMatrix,
  validateQualificationRunInventory,
} from "../scripts/sample-contract.mjs";
import type { QualificationEvidenceInventory } from "../scripts/sample-contract.mjs";

// real samples/evidence tree for the now genuinely qualified First Map,
// Imagery and Terrain, Universal Service Explorer, and ArcGIS Migration
// Workbench journeys. That real I/O regularly exceeds vitest's 5s default
// under full-suite contention; it was effectively instant against the
// previously always-empty evidence set, so this was never exercised before.
// Four qualified journeys' worth of receipts (up from one) need more
// headroom than the original single-journey budget.
vi.setConfig({ testTimeout: 60_000 });

const readJson = async (file: string) => JSON.parse(await readFile(file, "utf8"));

async function canonicalInputs() {
  const [catalog, packageJson, supportTruth] = await Promise.all([
    readJson("samples/catalog.v2.json"),
    readJson("package.json"),
    readJson("config/support-manifest.v1.json"),
  ]);
  const qualificationEvidence = await collectQualificationEvidence(catalog);
  return { catalog, packageJson, supportTruth, qualificationEvidence };
}

async function copyEstablishedMatrixSidecars(receiptRoot: string) {
  let established: { lanes: Array<{ sampleId: string; receiptPath: string }> };
  try {
    // canonicalInputs already validated this registry and its real sidecars.
    established = await readJson("samples/contract/v2/release-matrix-lanes.v1.json");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
  // Keep the canonical registry authoritative. Satisfy its sealed sidecar input
  // with the actual bytes so orphan tests reach inventory validation instead of
  // accidentally testing a missing release-matrix prerequisite.
  for (const lane of established.lanes) {
    const sampleRoot = path.join(receiptRoot, lane.sampleId);
    await mkdir(sampleRoot, { recursive: true });
    const copied = path.join(sampleRoot, path.basename(lane.receiptPath));
    await copyFile(lane.receiptPath, copied);
    expect(await readFile(copied)).toEqual(await readFile(lane.receiptPath));
  }
}

function qualificationReceipts(
  sampleId: string,
  window: { observedAt: string; expiresAt: string } = {
    observedAt: "2026-07-16T12:00:00.000Z",
    expiresAt: "2026-07-23T12:00:00.000Z",
  },
): QualificationEvidenceInventory["samples"][number]["receipts"] {
  const gates = [
    "accessibility",
    "browser",
    "console",
    "fixture",
    "live",
    "packed-build",
    "performance",
    "responsive",
    "screenshot",
  ];
  const runRoot = `samples/evidence/${sampleId}/runs/11111111-1111-4111-8111-111111111111`;
  return gates.map((gate) => ({
    gate,
    sdkMode: gate === "packed-build" ? "packed" : "source",
    sourceRevision: "a".repeat(40),
    sourceDigest: "b".repeat(64),
    runRoot,
    observedAt: window.observedAt,
    expiresAt: window.expiresAt,
    path: `samples/evidence/${sampleId}/receipts/${gate}.v1.json`,
    sha256: "c".repeat(64),
    artifact: {
      kind: `${gate}-report`,
      path: `${runRoot}/artifacts/${gate}.json`,
      bytes: 100,
      sha256: "d".repeat(64),
    },
  }));
}

// imagery-terrain and service-explorer are now also genuinely qualified
// alongside first-map. These adversarial/isolation scenarios are written
// against a single promoted journey, so demote every other real golden
// journey (and its candidate sample's track) back to non-golden in the
// clone -- validateQualificationEvidenceInput only requires evidence
// coverage for journeys whose status is "qualified", but leaving another
// sample's track at "golden" while its journey is demoted would still be an
// inconsistent catalog for the rest of the generation/validation pipeline.
function demoteOtherGoldenJourneys(catalog: Record<string, unknown>, keepJourneyId: string) {
  for (const journey of catalog.goldenJourneys as Array<{ id: string; status: string }>) {
    if (journey.id !== keepJourneyId) journey.status = "planned";
  }
  const keepJourney = (catalog.goldenJourneys as Array<{ id: string; candidateSampleId: string }>).find(
    (candidate) => candidate.id === keepJourneyId,
  );
  for (const sample of catalog.samples as Array<{ id: string; track: string }>) {
    if (sample.track === "golden" && sample.id !== keepJourney?.candidateSampleId) sample.track = "lab";
  }
}

async function promotedFirstMap(window?: { observedAt: string; expiresAt: string }) {
  const inputs = await canonicalInputs();
  const catalog = structuredClone(inputs.catalog);
  demoteOtherGoldenJourneys(catalog, "first-map");
  const journey = catalog.goldenJourneys.find((candidate: { id: string }) => candidate.id === "first-map");
  const sample = catalog.samples.find((candidate: { id: string }) => candidate.id === journey.candidateSampleId);
  journey.status = "qualified";
  sample.track = "golden";
  sample.validationProfile = "golden-browser";
  // Isolate down to first-map alone: demote migration-workbench (the
  // catalog's other, now genuinely qualified, golden sample) back out so
  // this helper's single-sample qualificationEvidence still exactly covers
  // every catalog-qualified golden sample.
  const otherJourney = catalog.goldenJourneys.find((candidate: { id: string }) => candidate.id === "arcgis-migration");
  const otherSample = catalog.samples.find(
    (candidate: { id: string }) => candidate.id === otherJourney.candidateSampleId,
  );
  otherJourney.status = "planned";
  otherSample.track = "lab";
  otherSample.validationProfile = "browser-lab";
  const qualificationEvidence: QualificationEvidenceInventory = {
    format: "honua.sdk.sample-qualification-evidence.v1",
    schemaVersion: 1,
    samples: [{ sampleId: sample.id, receipts: qualificationReceipts(sample.id, window) }],
  };
  return {
    ...inputs,
    catalog,
    sample,
    qualificationEvidence,
    matrix: generateCapabilitySampleMatrix(catalog, inputs.packageJson, inputs.supportTruth, qualificationEvidence),
  };
}

describe("capability-to-sample matrix contract", () => {
  it("keeps a compact contract fixture schema-valid with every visible gap state", async () => {
    const fixture = await readJson("samples/contract/v2/fixtures/capability-sample-matrix.fixture.json");

    await expect(validateCapabilitySampleMatrix(fixture)).resolves.toBeUndefined();
    expect(fixture.gaps.map((gap: { coverageState: string }) => gap.coverageState).sort()).toEqual([
      "experimental",
      "partial",
      "planned",
      "unsupported",
    ]);
  });

  it("deterministically projects all four authorities without inventing qualification", async () => {
    const inputs = await canonicalInputs();
    const matrix = generateCapabilitySampleMatrix(
      inputs.catalog,
      inputs.packageJson,
      inputs.supportTruth,
      inputs.qualificationEvidence,
    );

    await expect(validateCapabilitySampleMatrix(matrix, inputs)).resolves.toBeUndefined();
    expect(
      generateCapabilitySampleMatrix(
        inputs.catalog,
        inputs.packageJson,
        inputs.supportTruth,
        inputs.qualificationEvidence,
      ),
    ).toEqual(matrix);
    expect(matrix.samples).toHaveLength(29);
    expect(matrix.protocolOperations).toHaveLength(
      inputs.supportTruth.protocols.length * inputs.supportTruth.protocolOperations.length,
    );
    // Experimental claims, such as Preview alert draft validation, must not
    // invent a qualified sample or GA support.
    expect(matrix.supportClaims).toHaveLength(39);
    expect(matrix.supportClaims.find((claim) => claim.id === "alerts-draft-evaluation-preview")).toMatchObject({
      supportStatus: "experimental",
      coverage: { qualifyingSampleIds: [] },
    });
    // 21 = the 16 stable and 5 experimental entrypoints in config/public-surface.json.
    expect(matrix.packageEntrypoints).toHaveLength(21);
    expect(matrix.packageEntrypoints.find((entrypoint) => entrypoint.subpath === "./grpc-web")).toMatchObject({
      subpath: "./grpc-web",
      supportStatus: "supported",
    });
    expect(matrix.packageEntrypoints.find((entrypoint) => entrypoint.subpath === "./client-compat")).toMatchObject({
      subpath: "./client-compat",
      supportStatus: "supported",
    });
    expect(matrix.packageEntrypoints.find((entrypoint) => entrypoint.subpath === "./cloud-native")).toMatchObject({
      subpath: "./cloud-native",
      supportStatus: "experimental",
    });
    // imagery-cog-quickstart, maplibre-quickstart, migration-workbench, and
    // service-explorer are the four real, evidence-backed qualified samples
    // (the Imagery and Terrain, First Map, ArcGIS Migration Workbench, and
    // Universal Service Explorer golden journeys); everything else must stay
    // unqualified.
    expect(matrix.evidenceBindings).toHaveLength(4);
    expect(matrix.evidenceBindings[0]).toMatchObject({ sampleId: "imagery-cog-quickstart" });
    expect(matrix.evidenceBindings[1]).toMatchObject({ sampleId: "maplibre-quickstart" });
    expect(matrix.evidenceBindings[2]).toMatchObject({ sampleId: "migration-workbench" });
    expect(matrix.evidenceBindings[3]).toMatchObject({ sampleId: "service-explorer" });
    expect(matrix.inputs.qualificationEvidence).toMatchObject({ receiptCount: 36 });
    expect(Object.values(matrix.inputs).every((input) => /^[a-f0-9]{64}$/.test(String(input.sha256)))).toBe(true);
    expect(JSON.stringify(matrix)).not.toContain("generatedAt");
    expect(
      matrix.samples.filter((sample) => sample.qualification.state === "qualified").map((sample) => sample.id),
    ).toEqual(["imagery-cog-quickstart", "maplibre-quickstart", "migration-workbench", "service-explorer"]);

    expect(matrix.goldenJourneys.find((journey) => journey.id === "first-map")?.coverage.state).toBe("qualified");
    expect(matrix.goldenJourneys.find((journey) => journey.id === "imagery-terrain")?.coverage.state).toBe("qualified");
    expect(matrix.goldenJourneys.find((journey) => journey.id === "arcgis-migration")?.coverage.state).toBe(
      "qualified",
    );
    expect(matrix.goldenJourneys.find((journey) => journey.id === "cloud-native-analysis")?.coverage.state).toBe(
      "experimental",
    );
    expect(
      matrix.protocolOperations.find((cell) => cell.id === "geoservices-feature-service:query:protocol-adapter:native"),
    ).toMatchObject({ supportStatus: "supported", coverage: { state: "partial" } });
    expect(matrix.protocolOperations.find((cell) => cell.id === "wms:applyEdits:default")).toMatchObject({
      supportStatus: "unsupported",
      coverage: { state: "unsupported" },
    });
    expect(matrix.packageEntrypoints.find((entrypoint) => entrypoint.subpath === "./app")).toBeUndefined();
    expect(new Set(matrix.gaps.map((gap) => gap.coverageState))).toEqual(
      new Set(["partial", "planned", "experimental", "unsupported"]),
    );
  });

  it("requires receipt-backed catalog promotion and keeps ambiguous protocol joins non-qualified", async () => {
    const inputs = await canonicalInputs();
    const catalog = structuredClone(inputs.catalog);
    demoteOtherGoldenJourneys(catalog, "first-map");
    const journey = catalog.goldenJourneys.find((candidate: { id: string }) => candidate.id === "first-map");
    const sample = catalog.samples.find((candidate: { id: string }) => candidate.id === journey.candidateSampleId);
    journey.status = "qualified";
    sample.track = "golden";
    sample.validationProfile = "golden-browser";
    // Isolate down to first-map alone: demote migration-workbench (the
    // catalog's other, now genuinely qualified, golden sample) back out so
    // this sub-case's single-sample qualificationEvidence still exactly
    // covers every catalog-qualified golden sample.
    const otherJourney = catalog.goldenJourneys.find(
      (candidate: { id: string }) => candidate.id === "arcgis-migration",
    );
    const otherSample = catalog.samples.find(
      (candidate: { id: string }) => candidate.id === otherJourney.candidateSampleId,
    );
    otherJourney.status = "planned";
    otherSample.track = "lab";
    otherSample.validationProfile = "browser-lab";

    // maplibre-quickstart is now genuinely qualified with real evidence, so
    // inputs.qualificationEvidence would no longer disagree with the catalog
    // here. Use an explicitly empty inventory to isolate "catalog claims
    // qualified, evidence provides nothing" from "evidence is real but
    // stale/mismatched", which the later sub-cases in this test cover.
    const emptyEvidence: QualificationEvidenceInventory = {
      format: "honua.sdk.sample-qualification-evidence.v1",
      schemaVersion: 1,
      samples: [],
    };
    expect(() =>
      generateCapabilitySampleMatrix(catalog, inputs.packageJson, inputs.supportTruth, emptyEvidence),
    ).toThrow("qualification evidence must exactly cover catalog-qualified golden samples");

    const qualificationEvidence: QualificationEvidenceInventory = {
      format: "honua.sdk.sample-qualification-evidence.v1",
      schemaVersion: 1,
      samples: [{ sampleId: sample.id, receipts: qualificationReceipts(sample.id) }],
    };
    const matrix = generateCapabilitySampleMatrix(
      catalog,
      inputs.packageJson,
      inputs.supportTruth,
      qualificationEvidence,
    );

    expect(matrix.goldenJourneys.find((candidate) => candidate.id === "first-map")?.coverage.state).toBe("qualified");
    expect(matrix.samples.find((candidate) => candidate.id === sample.id)?.qualification).toMatchObject({
      state: "qualified",
      evidence: { sdkModes: ["packed", "source"] },
    });
    expect(matrix.evidenceBindings).toHaveLength(1);
    expect(matrix.evidenceBindings[0]).toMatchObject({
      sampleId: sample.id,
      source: { path: sample.sourcePath, receipts: expect.any(Array) },
      packed: { gate: "packed-build", sdkMode: "packed" },
    });
    // maplibre-quickstart's catalog protocols are geoservices + ogc-features
    // (not grpc); ogc-features:query:protocol-adapter:native is the cell it
    // unambiguously qualifies on its own.
    expect(
      matrix.protocolOperations.find((cell) => cell.id === "ogc-features:query:protocol-adapter:native")?.coverage
        .state,
    ).toBe("qualified");
    expect(
      matrix.protocolOperations.find((cell) => cell.id === "geoservices-feature-service:query:protocol-adapter:native")
        ?.coverage.state,
    ).toBe("partial");

    const sourceOnly = structuredClone(qualificationEvidence);
    sourceOnly.samples[0].receipts.find((receipt) => receipt.gate === "packed-build")!.sdkMode = "source";
    expect(() => generateCapabilitySampleMatrix(catalog, inputs.packageJson, inputs.supportTruth, sourceOnly)).toThrow(
      "packed-mode packed-build receipt",
    );

    const packedOnly = structuredClone(qualificationEvidence);
    for (const receipt of packedOnly.samples[0].receipts) receipt.sdkMode = "packed";
    expect(() => generateCapabilitySampleMatrix(catalog, inputs.packageJson, inputs.supportTruth, packedOnly)).toThrow(
      "requires source-mode receipts",
    );
  });

  it("rejects fixture-backed orphan, stale, and overstated evidence joins before publication", async () => {
    const adversaries = await readJson("samples/contract/v2/fixtures/capability-sample-matrix.adversarial.json");
    expect(adversaries).toMatchObject({
      format: "honua.sdk.capability-sample-matrix-adversaries.v1",
      schemaVersion: 1,
    });
    expect(adversaries.cases.map((entry: { kind: string }) => entry.kind)).toEqual([
      "orphan-binding",
      "stale-receipts",
      "overstated-protocol-join",
      "overstated-support-claim-join",
      "overstated-package-entrypoint-join",
    ]);

    const stale = adversaries.cases.find((entry: { kind: string }) => entry.kind === "stale-receipts");
    const promoted = await promotedFirstMap({ observedAt: stale.observedAt, expiresAt: stale.expiresAt });

    const orphan = adversaries.cases.find((entry: { kind: string }) => entry.kind === "orphan-binding");
    const orphanMatrix = structuredClone(promoted.matrix);
    orphanMatrix.evidenceBindings.push({
      ...structuredClone(orphanMatrix.evidenceBindings[0]),
      id: orphan.bindingId,
      sampleId: orphan.sampleId,
    });
    await expect(validateCapabilitySampleMatrix(orphanMatrix)).rejects.toThrow(orphan.expectedFailure);

    await expect(validateCapabilitySampleMatrix(promoted.matrix)).rejects.toThrow(stale.expectedFailure);

    const overstated = adversaries.cases.find((entry: { kind: string }) => entry.kind === "overstated-protocol-join");
    const overstatedMatrix = structuredClone(promoted.matrix);
    const target = overstatedMatrix.protocolOperations.find((cell: { id: string }) => cell.id === overstated.targetId);
    const qualified = overstatedMatrix.protocolOperations.find(
      (cell: { id: string }) => cell.id === overstated.qualifiedCoverageSourceId,
    );
    if (!target || !qualified) throw new Error("adversarial protocol coverage fixture references an unknown cell");
    target.coverage = structuredClone(qualified.coverage);
    await expect(validateCapabilitySampleMatrix(overstatedMatrix)).rejects.toThrow(overstated.expectedFailure);

    const overstatedClaim = adversaries.cases.find(
      (entry: { kind: string }) => entry.kind === "overstated-support-claim-join",
    );
    const overstatedClaimMatrix = structuredClone(promoted.matrix);
    const targetClaim = overstatedClaimMatrix.supportClaims.find(
      (claim: { id: string }) => claim.id === overstatedClaim.targetId,
    );
    const claimCoverageSource = overstatedClaimMatrix.protocolOperations.find(
      (cell: { id: string }) => cell.id === overstatedClaim.qualifiedCoverageSourceId,
    );
    if (!targetClaim || !claimCoverageSource) {
      throw new Error("adversarial support-claim fixture references an unknown target or coverage source");
    }
    targetClaim.coverage = structuredClone(claimCoverageSource.coverage);
    await expect(validateCapabilitySampleMatrix(overstatedClaimMatrix)).rejects.toThrow(
      overstatedClaim.expectedFailure,
    );

    const overstatedEntrypoint = adversaries.cases.find(
      (entry: { kind: string }) => entry.kind === "overstated-package-entrypoint-join",
    );
    const overstatedEntrypointMatrix = structuredClone(promoted.matrix);
    const targetEntrypoint = overstatedEntrypointMatrix.packageEntrypoints.find(
      (entrypoint: { subpath: string }) => entrypoint.subpath === overstatedEntrypoint.targetId,
    );
    const entrypointCoverageSource = overstatedEntrypointMatrix.packageEntrypoints.find(
      (entrypoint: { subpath: string }) => entrypoint.subpath === overstatedEntrypoint.qualifiedCoverageSourceId,
    );
    if (!targetEntrypoint || !entrypointCoverageSource) {
      throw new Error("adversarial package-entrypoint fixture references an unknown target or coverage source");
    }
    targetEntrypoint.coverage = structuredClone(entrypointCoverageSource.coverage);
    await expect(validateCapabilitySampleMatrix(overstatedEntrypointMatrix)).rejects.toThrow(
      overstatedEntrypoint.expectedFailure,
    );
  });

  it("rejects orphan qualification evidence roots after satisfying established matrix sidecars", async () => {
    const inputs = await canonicalInputs();
    const receiptRoot = await mkdtemp(path.join(os.tmpdir(), "honua-matrix-orphan-"));
    try {
      await copyEstablishedMatrixSidecars(receiptRoot);
      await mkdir(path.join(receiptRoot, "missing-sample"));
      await expect(collectQualificationEvidence(inputs.catalog, { receiptRoot })).rejects.toThrow(
        "qualification evidence root has orphan or missing entries",
      );
    } finally {
      await rm(receiptRoot, { recursive: true, force: true });
    }
  });

  it("bounds adversarial excess evidence roots at the first unexpected entry", async () => {
    const inputs = await canonicalInputs();
    const receiptRoot = await mkdtemp(path.join(os.tmpdir(), "honua-matrix-excess-root-"));
    try {
      await copyEstablishedMatrixSidecars(receiptRoot);
      for (let index = 0; index < 128; index += 1) {
        await mkdir(path.join(receiptRoot, `unexpected-${index.toString().padStart(3, "0")}`));
      }
      // The catalog currently has exactly four catalog-qualified journeys
      // (first-map/maplibre-quickstart, imagery-terrain/imagery-cog-quickstart,
      // arcgis-migration/migration-workbench, and
      // service-explorer/service-explorer), so the root bound is 4: the
      // walk must stop at the fifth root entry rather than reading
      // all 128.
      await expect(collectQualificationEvidence(inputs.catalog, { receiptRoot })).rejects.toThrow(
        "qualification evidence root has orphan or missing entries; found more than 4 entries",
      );
    } finally {
      await rm(receiptRoot, { recursive: true, force: true });
    }
  });

  it("admits only the bounded published visual rollover run set", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "honua-matrix-run-rollover-"));
    const sampleId = "imagery-cog-quickstart";
    const currentRuns = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
    ];
    const publishedRuns = [
      "55555555-5555-4555-8555-555555555555",
      "66666666-6666-4666-8666-666666666666",
      "77777777-7777-4777-8777-777777777777",
      "88888888-8888-4888-8888-888888888888",
    ];
    const gates = [
      "accessibility",
      "browser",
      "console",
      "fixture",
      "live",
      "packed-build",
      "performance",
      "responsive",
      "screenshot",
    ];
    const runForGate = (runs: string[], gate: string) => {
      if (gate === "packed-build") return runs[0];
      if (["browser", "accessibility", "console", "responsive", "screenshot", "performance"].includes(gate)) {
        return runs[1];
      }
      return gate === "fixture" ? runs[2] : runs[3];
    };
    const receipts = qualificationReceipts(sampleId).map((receipt) => ({
      ...receipt,
      runRoot: `samples/evidence/${sampleId}/runs/${runForGate(currentRuns, receipt.gate)}`,
    }));
    const publishedVisualEvidence = {
      format: "honua.sdk.golden-journey-visual-evidence.v1",
      schemaVersion: 1,
      qualifiedGoldenJourneys: [
        {
          sampleId,
          semanticEvidence: gates.map((gate) => ({
            gate,
            runRoot: `samples/evidence/${sampleId}/runs/${runForGate(publishedRuns, gate)}`,
          })),
        },
      ],
    };
    try {
      for (const runId of [...currentRuns, ...publishedRuns]) {
        await mkdir(path.join(root, sampleId, "runs", runId), { recursive: true });
      }
      await expect(
        validateQualificationRunInventory(root, sampleId, receipts, publishedVisualEvidence),
      ).resolves.toBeUndefined();

      await mkdir(path.join(root, sampleId, "runs", "99999999-9999-4999-8999-999999999999"));
      await expect(
        validateQualificationRunInventory(root, sampleId, receipts, publishedVisualEvidence),
      ).rejects.toThrow("found more than 8 entries for its exact expected set");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects an unrelated fifth run when published visual evidence matches current receipts", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "honua-matrix-run-fifth-"));
    const sampleId = "imagery-cog-quickstart";
    const runIds = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
      "44444444-4444-4444-8444-444444444444",
    ];
    const runForGate = (gate: string) => {
      if (gate === "packed-build") return runIds[0];
      if (["browser", "accessibility", "console", "responsive", "screenshot", "performance"].includes(gate)) {
        return runIds[1];
      }
      return gate === "fixture" ? runIds[2] : runIds[3];
    };
    const receipts = qualificationReceipts(sampleId).map((receipt) => ({
      ...receipt,
      runRoot: `samples/evidence/${sampleId}/runs/${runForGate(receipt.gate)}`,
    }));
    const publishedVisualEvidence = {
      qualifiedGoldenJourneys: [
        {
          sampleId,
          semanticEvidence: receipts.map((receipt) => ({ gate: receipt.gate, runRoot: receipt.runRoot })),
        },
      ],
    };
    try {
      for (const runId of [...runIds, "55555555-5555-4555-8555-555555555555"]) {
        await mkdir(path.join(root, sampleId, "runs", runId), { recursive: true });
      }
      await expect(
        validateQualificationRunInventory(root, sampleId, receipts, publishedVisualEvidence),
      ).rejects.toThrow("found more than 4 entries for its exact expected set");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("preserves Node-only exports without adding a browser fallback", async () => {
    const inputs = await canonicalInputs();
    const matrix = generateCapabilitySampleMatrix(
      inputs.catalog,
      inputs.packageJson,
      inputs.supportTruth,
      inputs.qualificationEvidence,
    );
    const entry = matrix.packageEntrypoints.find((candidate) => candidate.subpath === "./geoparquet/node");
    const nativeTargets = {
      types: "./dist/src/geoparquet/node.d.ts",
      node: "./dist/src/geoparquet/node.js",
    };
    expect(entry?.targets).toEqual(nativeTargets);
    expect(matrix).toMatchObject({ format: "honua.site.sdk-capability-sample-matrix.v2", schemaVersion: 2 });
    const legacy = projectLegacyCapabilitySampleMatrix(matrix);
    expect(legacy).toMatchObject({ format: "honua.site.sdk-capability-sample-matrix.v1", schemaVersion: 1 });
    expect(legacy.inputs).toEqual(matrix.inputs);
    expect(legacy.packageEntrypoints).toHaveLength(matrix.packageEntrypoints.length - 1);
    expect(legacy.dimensions.packageEntrypoints).toEqual(legacy.packageEntrypoints.map((item) => item.subpath));
    expect(legacy.dimensions.packageEntrypoints).not.toContain("./geoparquet/node");
    expect(
      legacy.gaps.some((gap) => gap.targetType === "package-entrypoint" && gap.targetId === "./geoparquet/node"),
    ).toBe(false);
    expect(matrix.dimensions.packageEntrypoints).toContain("./geoparquet/node");
    await expect(validateCapabilitySampleMatrix(legacy, inputs)).resolves.toBeUndefined();
    const invalidLegacy = structuredClone(matrix);
    invalidLegacy.format = "honua.site.sdk-capability-sample-matrix.v1";
    invalidLegacy.schemaVersion = 1;
    await expect(validateCapabilitySampleMatrix(invalidLegacy)).rejects.toThrow();
    await expect(validateCapabilitySampleMatrix(matrix, inputs)).resolves.toBeUndefined();
    for (const targets of [
      { types: "./dist/src/geoparquet/node.d.ts", default: "./dist/src/geoparquet/node.js" },
      { ...nativeTargets, default: "./dist/src/geoparquet/node.js" },
      { ...nativeTargets, browser: "./dist/src/geoparquet/node.js" },
      { types: "./dist/src/geoparquet/node.d.ts", node: "./dist/../outside.js" },
      { types: "./dist/src/geoparquet/node.d.ts", node: "./dist/src/geoparquet/node.json" },
    ]) {
      const invalidPackage = structuredClone(inputs.packageJson);
      invalidPackage.exports["./geoparquet/node"] = targets;
      expect(() =>
        generateCapabilitySampleMatrix(
          inputs.catalog,
          invalidPackage,
          inputs.supportTruth,
          inputs.qualificationEvidence,
        ),
      ).toThrow();
    }
    const invalidMatrix = structuredClone(matrix);
    const nativeEntry = invalidMatrix.packageEntrypoints.find((candidate) => candidate.subpath === "./geoparquet/node");
    if (!nativeEntry) throw new Error("Missing native entry");
    nativeEntry.targets = { ...nativeTargets, default: "./dist/src/geoparquet/node.js" };
    await expect(validateCapabilitySampleMatrix(invalidMatrix)).rejects.toThrow();
  });

  it("rejects export, join, target, and support-claim reference drift", async () => {
    const inputs = await canonicalInputs();

    const missingExport = structuredClone(inputs.packageJson);
    delete missingExport.exports["./map"];
    expect(() =>
      generateCapabilitySampleMatrix(inputs.catalog, missingExport, inputs.supportTruth, inputs.qualificationEvidence),
    ).toThrow("package exports and support lifecycle entrypoints must match exactly");

    const escapingTarget = structuredClone(inputs.packageJson);
    escapingTarget.exports["./map"].default = "./dist/../outside.js";
    expect(() =>
      generateCapabilitySampleMatrix(inputs.catalog, escapingTarget, inputs.supportTruth, inputs.qualificationEvidence),
    ).toThrow("default export target must be a normalized dist path");

    const badEquivalent = structuredClone(inputs.supportTruth);
    badEquivalent.packageLifecycle.entrypoints.find(
      (entrypoint: { subpath: string }) => entrypoint.subpath === "./browser",
    ).apiEquivalent = "./missing";
    expect(() =>
      generateCapabilitySampleMatrix(inputs.catalog, inputs.packageJson, badEquivalent, inputs.qualificationEvidence),
    ).toThrow("./browser: unknown API-equivalent export ./missing");

    const badJoin = structuredClone(inputs.supportTruth);
    badJoin.consumerContracts.sampleCatalog.protocols.odata.supportClaimIds = ["missing-claim"];
    expect(() =>
      generateCapabilitySampleMatrix(inputs.catalog, inputs.packageJson, badJoin, inputs.qualificationEvidence),
    ).toThrow("odata: unknown catalog support-claim binding missing-claim");

    const badApiReference = structuredClone(inputs.supportTruth);
    badApiReference.supportClaims[0].api = "@honua/sdk-js/not-exported";
    expect(() =>
      generateCapabilitySampleMatrix(inputs.catalog, inputs.packageJson, badApiReference, inputs.qualificationEvidence),
    ).toThrow("API references missing package export ./not-exported");
  });
});

describe("experimental support claims in the capability matrix", () => {
  it("projects the warehouse and agent claims as experimental with no qualifying sample", async () => {
    const inputs = await canonicalInputs();
    const matrix = generateCapabilitySampleMatrix(
      inputs.catalog,
      inputs.packageJson,
      inputs.supportTruth,
      inputs.qualificationEvidence,
    );
    for (const id of [
      "warehouse-governed-source-honua-facade",
      "nl-map-control-client-only",
      "studio-agent-honua-facade",
    ]) {
      expect(matrix.supportClaims.find((claim) => claim.id === id)).toMatchObject({
        supportStatus: "experimental",
        coverage: { qualifyingSampleIds: [] },
      });
    }
  });
});
