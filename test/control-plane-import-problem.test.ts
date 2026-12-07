import { describe, expect, it } from "vitest";

import {
  HONUA_IMPORT_TARGET_EXISTS_CODE,
  HonuaCommandError,
  HonuaImportTargetExistsError,
  createHonuaCommandRuntime,
  createHonuaControlPlane,
  importCreateCommand,
  isHonuaImportTargetExistsError,
} from "../src/control-plane/index.js";
import { HonuaClient, HonuaHttpError } from "../src/index.js";

const SERVER_URL_IMPORT_FIELDS = new Set([
  "sourceUrl",
  "fileName",
  "tableName",
  "targetSchema",
  "sourceSrid",
  "datumTransformationWkid",
  "datumTransformationName",
  "coordinateEpoch",
  "targetSrid",
  "loadMode",
  "forceBackground",
  "trackProgress",
]);

const rowError = {
  code: "import.geometry_missing",
  severity: "error",
  path: "/features/3",
  fieldId: "geometry",
  message: "Feature has no geometry.",
};
const warning = { code: "import.warning", severity: "warning", message: "2 records were skipped." };
const problem = {
  type: "https://honua.io/problems/admin",
  title: "Unprocessable Entity",
  status: 422,
  detail: "Every row failed validation.",
  code: "import.all_rows_failed",
  errors: [rowError, warning],
};

const targetExistsProblem = {
  type: "https://honua.io/problems/admin",
  title: "Conflict",
  status: 409,
  detail:
    "A table with this name already exists. Choose a new table name, or ask for the rows to be appended to it or to replace its rows.",
  code: HONUA_IMPORT_TARGET_EXISTS_CODE,
};

function clientAnswering(payload: unknown, status: number): HonuaClient {
  return new HonuaClient({
    baseUrl: "https://example.test",
    fetchFn: async () =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/problem+json" },
      }),
  });
}

function captureImportBodies() {
  const bodies: Record<string, unknown>[] = [];
  const runtime = createHonuaCommandRuntime({
    client: new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async (_input, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ jobId: "job-1", status: "Queued" }), {
          status: 202,
          headers: { "content-type": "application/json" },
        });
      },
    }),
  });
  return { bodies, runtime };
}

function expectOnlyServerFields(body: Record<string, unknown>) {
  for (const key of Object.keys(body)) {
    expect(SERVER_URL_IMPORT_FIELDS.has(key), `unexpected import field "${key}"`).toBe(true);
  }
}

describe("control-plane import problem responses", () => {
  it("rejects a refused import with the problem's code, per-row errors and warnings", async () => {
    const refused = createHonuaControlPlane({ client: clientAnswering(problem, 422) }).imports.create({
      sourceKind: "url",
      sourceUrl: "https://data.example.test/parcels.geojson",
    });

    await expect(refused).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 422,
      message: "HTTP 422: Every row failed validation.",
      body: problem,
      receipt: { code: "import.all_rows_failed", fieldErrors: [rowError, warning] },
    });
  });
});

it("maps 409 import.target_exists to a typed HonuaImportTargetExistsError", async () => {
  const controlPlane = createHonuaControlPlane({ client: clientAnswering(targetExistsProblem, 409) });
  const caught = await controlPlane.imports
    .create({
      sourceKind: "geojson",
      sourceUrl: "https://data.example.test/parcels.geojson",
      title: "Parcels",
      options: { targetSchema: "public" },
    })
    .catch((error: unknown) => error);

  expect(caught).toBeInstanceOf(HonuaImportTargetExistsError);
  expect(caught).toBeInstanceOf(HonuaHttpError);
  expect(isHonuaImportTargetExistsError(caught)).toBe(true);
  expect(caught).toMatchObject({
    name: "HonuaImportTargetExistsError",
    statusCode: 409,
    errorCode: "import.target_exists",
    tableName: "Parcels",
    targetSchema: "public",
    problem: targetExistsProblem,
    receipt: { code: "import.target_exists" },
  });
});

it("sends only server-accepted fields for import.create with no default targetSrid or overwriteExisting", async () => {
  const { bodies, runtime } = captureImportBodies();
  await runtime.execute(
    importCreateCommand,
    { sourceKind: "geojson", sourceUrl: "https://data.example.test/parcels.geojson", title: "Parcels" },
    { transport: "sdk" },
  );

  const defaultBody = bodies[0]!;
  expectOnlyServerFields(defaultBody);
  expect(defaultBody).toEqual({
    sourceUrl: "https://data.example.test/parcels.geojson",
    fileName: "parcels.geojson",
    tableName: "Parcels",
    forceBackground: true,
    trackProgress: true,
  });
  expect("overwriteExisting" in defaultBody).toBe(false);
  expect("targetSrid" in defaultBody).toBe(false);
  expect("loadMode" in defaultBody).toBe(false);
});

it("sends loadMode: Replace for import.create only when explicitly provided", async () => {
  const { bodies, runtime } = captureImportBodies();
  await runtime.execute(
    importCreateCommand,
    {
      sourceKind: "geojson",
      sourceUrl: "https://data.example.test/parcels.geojson",
      title: "Parcels",
      loadMode: "Replace",
    },
    { transport: "sdk" },
  );

  const replaceBody = bodies[0]!;
  expectOnlyServerFields(replaceBody);
  expect(replaceBody).toEqual({
    sourceUrl: "https://data.example.test/parcels.geojson",
    fileName: "parcels.geojson",
    tableName: "Parcels",
    loadMode: "Replace",
    forceBackground: true,
    trackProgress: true,
  });
});

it("surfaces 409 import.target_exists through import.create as a conflict HonuaCommandError", async () => {
  const runtime = createHonuaCommandRuntime({ client: clientAnswering(targetExistsProblem, 409) });
  const caught = await runtime
    .execute(
      importCreateCommand,
      { sourceKind: "geojson", sourceUrl: "https://data.example.test/parcels.geojson", title: "Parcels" },
      { transport: "sdk" },
    )
    .catch((error: unknown) => error);

  expect(caught).toBeInstanceOf(HonuaCommandError);
  expect(caught).toMatchObject({
    kind: "conflict",
    commandId: "import.create",
    statusCode: 409,
    problem: targetExistsProblem,
  });
  expect(isHonuaImportTargetExistsError((caught as HonuaCommandError).cause)).toBe(true);
});
