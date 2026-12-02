import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { run } from "../src/cli/main.js";
import { createHonuaCommandRuntime, sceneResolveCommand } from "../src/control-plane/index.js";
import { HonuaClient } from "../src/index.js";
import { makeRecorder } from "./helpers/cli-http-recorder.js";
import { captureOutput } from "./helpers/cli-output.js";
import { compileSchemaFile } from "./helpers/schema-file-validator.js";

const SCENE_MATRIX_HEADER_FIXTURE = "scene-matrix-fixture-7f3a";
const DATASET_ID = "da6092da-af15-4860-9595-81156c610899";
const workDir = mkdtempSync(join(tmpdir(), "honua-scene-matrix-"));
const archivePath = join(workDir, "downtown.zip");
writeFileSync(archivePath, "archive bytes");

const validateDocument = compileSchemaFile("schemas/honua-scene-cli-output.v1.json");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterAll(() => rmSync(workDir, { recursive: true, force: true }));

function problem(status: number, title: string) {
  return {
    status,
    body: { type: "about:blank", title, status },
    headers: { "content-type": "application/problem+json" },
  };
}

interface ServerReply {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}

async function runScene(args: string[], reply: ServerReply) {
  const { requests, fetchFn } = makeRecorder(() => reply);
  vi.stubGlobal("fetch", fetchFn);
  const output = captureOutput();
  const code = await run([
    "scene",
    ...args,
    "--json",
    "--base-url",
    "https://scenes.test",
    "--api-key",
    SCENE_MATRIX_HEADER_FIXTURE,
  ]);
  output.restore();
  return { code, requests, stdout: output.stdout(), stderr: output.stderr() };
}

const importArchive = ["import", archivePath, "--format", "3d-tiles", "--async", "--yes"];

const MATRIX = [
  {
    name: "expired or invalid auth",
    args: ["resolve", "downtown"],
    reply: problem(401, "Token expired"),
    exit: 2,
    kind: "authorization",
  },
  {
    name: "missing role, scope or edition",
    args: ["retire", DATASET_ID, "--yes"],
    reply: problem(403, "Missing scope"),
    exit: 2,
    kind: "authorization",
  },
  {
    name: "cross-tenant scene",
    args: ["resolve", "other-tenant-scene"],
    reply: problem(404, "Scene not found"),
    exit: 2,
    kind: "validation",
  },
  {
    name: "digest mismatch",
    args: importArchive,
    reply: problem(422, "Archive digest mismatch"),
    exit: 2,
    kind: "validation",
  },
  {
    name: "unsafe archive",
    args: importArchive,
    reply: problem(400, "Archive entry escapes its root"),
    exit: 2,
    kind: "validation",
  },
  {
    name: "conflict",
    args: ["retire", DATASET_ID, "--yes"],
    reply: problem(409, "Scene is referenced"),
    exit: 1,
    kind: "conflict",
  },
] as const;

describe("honua scene negative matrix", () => {
  it.each(MATRIX)("$name exits $exit with a $kind error document and no credential", async (row) => {
    const result = await runScene([...row.args], row.reply);
    expect(result.code).toBe(row.exit);
    expect(result.stdout).toBe("");
    const failure = JSON.parse(result.stderr);
    expect(validateDocument(failure), JSON.stringify(validateDocument.errors)).toBe(true);
    expect(failure).toMatchObject({
      kind: "honua.command.error.v1",
      errorKind: row.kind,
      statusCode: row.reply.status,
    });
    expect(failure.correlationId).toEqual(expect.any(String));
    expect(result.requests[0]?.headers["x-api-key"] ?? result.requests[0]?.headers.authorization).toContain(
      SCENE_MATRIX_HEADER_FIXTURE,
    );
    expect(`${result.stdout}${result.stderr}`).not.toContain(SCENE_MATRIX_HEADER_FIXTURE);
  });
});

describe("honua scene refusals, cancellation and deadlines", () => {
  it("refuses an archive with an unsupported extension before any request", async () => {
    const result = await runScene(
      ["import", join(workDir, "downtown.tar"), "--format", "3d-tiles", "--yes"],
      problem(500, "unused"),
    );
    expect(result.code).toBe(2);
    expect(validateDocument(JSON.parse(result.stderr))).toBe(true);
    expect(result.requests).toHaveLength(0);
  });

  it("keeps the credential out of dry-run receipts", async () => {
    const result = await runScene(["retire", DATASET_ID, "--dry-run"], problem(500, "unused"));
    expect(result.code).toBe(0);
    expect(result.requests).toHaveLength(0);
    const document = JSON.parse(result.stdout);
    expect(validateDocument(document), JSON.stringify(validateDocument.errors)).toBe(true);
    expect(document.receipt.status).toBe("dry-run");
    expect(result.stdout).not.toContain(SCENE_MATRIX_HEADER_FIXTURE);
  });

  it("reports caller cancellation as a cancelled command, not a transport failure", async () => {
    const { fetchFn } = makeRecorder(() => ({ body: {} }));
    const runtime = createHonuaCommandRuntime({ client: new HonuaClient({ baseUrl: "https://scenes.test", fetchFn }) });
    const controller = new AbortController();
    controller.abort();
    await expect(
      runtime.execute(sceneResolveCommand, { sceneId: "downtown" }, { transport: "mcp", signal: controller.signal }),
    ).rejects.toMatchObject({ kind: "cancelled", commandId: "scene.resolve" });
  });

  it("stops waiting at the deadline and exits nonzero", async () => {
    const running = { status: 200, body: { jobId: "job-slow", status: "running" } };
    const result = await runScene(["status", "job-slow", "--wait", "--timeout-ms", "1"], running);
    expect(result.code).toBe(1);
    expect(JSON.parse(result.stderr)).toMatchObject({ commandId: "scene.job.status", errorKind: "transport" });
  });
});

it("aborts a hanging in-flight scene status request at the deadline without dismissing the job", async () => {
  const methods: string[] = [];
  let aborted = false;
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    createHangingSceneFetch(methods, () => {
      aborted = true;
    }),
  );
  const output = captureOutput();
  try {
    const runPromise = run([
      "scene",
      "status",
      "job-hanging",
      "--wait",
      "--timeout-ms",
      "100",
      "--json",
      "--base-url",
      "https://scenes.test",
    ]);
    await vi.advanceTimersByTimeAsync(100);
    const code = await runPromise;

    expect(code).toBe(1);
    expect(aborted).toBe(true);
    expect(methods).not.toContain("DELETE");
    expect(JSON.parse(output.stderr())).toMatchObject({ commandId: "scene.job.status", errorKind: "transport" });
  } finally {
    output.restore();
    vi.useRealTimers();
  }
});

function createHangingSceneFetch(methods: string[], onAbort: () => void): typeof fetch {
  return (_input, init) => {
    methods.push((init?.method ?? "GET").toUpperCase());
    if (init?.signal?.aborted) {
      onAbort();
      return Promise.reject(init.signal.reason ?? new DOMException("Aborted", "AbortError"));
    }
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener(
        "abort",
        () => {
          onAbort();
          reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      );
    });
  };
}
