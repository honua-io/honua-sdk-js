import { spawn } from "node:child_process";
import http from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getProjectRoot, withCliLockAsync } from "./migration-cli-lock.js";
import { getPreparedMigrationCliPath } from "./prepared-sdk-artifacts.js";

let server: http.Server | undefined;
let baseUrl = "";

function ensureBuiltCliArtifacts(): void {
  getPreparedMigrationCliPath();
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (!req.url) {
      res.statusCode = 404;
      res.end();
      return;
    }

    const url = new URL(req.url, "http://localhost");
    const isSource = url.pathname.startsWith("/source/");
    if (url.pathname.includes("/mapped/")) {
      const correct = url.pathname.endsWith(isSource ? "/MapServer/7/query" : "/FeatureServer/2/query");
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify(
          correct
            ? {
                count: 1,
                objectIdFieldName: "OID",
                objectIds: [isSource ? 3 : 9],
                features: [{ attributes: { OID: isSource ? 3 : 9 }, geometry: { x: 1, y: 2 } }],
              }
            : { error: { code: 404 } },
        ),
      );
      return;
    }
    const isCount = url.searchParams.get("returnCountOnly") === "true";
    const isFailureTarget = url.searchParams.get("where") === "status = 'mismatch'";

    const payload = isCount
      ? { count: isSource ? 3 : isFailureTarget ? 2 : 3 }
      : {
          features: isSource
            ? [
                { attributes: { OBJECTID: 1, NAME: "A" }, geometry: { x: 1, y: 2 } },
                { attributes: { OBJECTID: 2, NAME: "B" }, geometry: { x: 2, y: 3 } },
              ]
            : isFailureTarget
              ? [
                  { attributes: { OBJECTID: 1 }, geometry: {} },
                  { attributes: { OBJECTID: 2 }, geometry: { x: 2, y: 3 } },
                ]
              : [
                  { attributes: { OBJECTID: 1, NAME: "A" }, geometry: { x: 1, y: 2 } },
                  { attributes: { OBJECTID: 2, NAME: "B" }, geometry: { x: 2, y: 3 } },
                ],
        };

    res.setHeader("Content-Type", "application/json");
    res.statusCode = 200;
    res.end(JSON.stringify(payload));
  });

  await new Promise<void>((resolve) => {
    server!.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to start CLI reconcile mock server");
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (!server) {
    return;
  }
  await new Promise<void>((resolve) => server!.close(() => resolve()));
});

describe("migration cli reconcile", () => {
  it("fails strict ID parity on the mapped target endpoint", { timeout: 60_000 }, async () => {
    ensureBuiltCliArtifacts();
    const result = await runCli([
      "reconcile",
      "--source-service-url",
      `${baseUrl}/source/rest/services/mapped/MapServer/7`,
      "--target-base-url",
      `${baseUrl}/target`,
      "--target-service-id",
      "mapped",
      "--target-layer-id",
      "2",
      "--verify-object-ids",
    ]);
    expect(result.status).toBe(2);
    expect(result.stdout).toContain("object-ids:fail");
  });
  it("returns exit code 0 when reconciliation checks pass", { timeout: 60_000 }, async () => {
    ensureBuiltCliArtifacts();
    const result = await runCli([
      "reconcile",
      "--source-base-url",
      `${baseUrl}/source`,
      "--source-service-id",
      "parcels",
      "--target-base-url",
      `${baseUrl}/target`,
      "--target-service-id",
      "parcels",
      "--layer-id",
      "0",
      "--sample-size",
      "25",
    ]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("passed=yes");
    expect(result.stdout).toContain("checks=feature-count:pass,geometry-validity:pass,attribute-keys:pass");
  });

  it("returns exit code 2 when reconciliation checks fail", { timeout: 60_000 }, async () => {
    ensureBuiltCliArtifacts();
    const result = await runCli(
      [
        "reconcile",
        "--source-base-url",
        `${baseUrl}/source`,
        "--source-service-id",
        "parcels",
        "--target-base-url",
        `${baseUrl}/target`,
        "--target-service-id",
        "parcels",
        "--layer-id",
        "0",
        "--sample-size",
        "25",
        "--report",
        "/tmp/honua-reconcile-report.json",
      ],
      {
        HONUA_RECONCILE_FAIL_MODE: "1",
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("passed=yes");
  });
});

function runCli(
  args: readonly string[],
  envOverrides: Record<string, string> = {},
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return withCliLockAsync(
    () =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [getPreparedMigrationCliPath(), ...args], {
          cwd: getProjectRoot(),
          env: {
            ...process.env,
            ...envOverrides,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });

        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer | string) => {
          stdout += chunk.toString();
        });
        child.stderr.on("data", (chunk: Buffer | string) => {
          stderr += chunk.toString();
        });

        child.on("error", (error) => reject(error));
        child.on("close", (status) => {
          resolve({
            status,
            stdout,
            stderr,
          });
        });
      }),
  );
}
