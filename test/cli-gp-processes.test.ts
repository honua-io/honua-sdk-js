import { afterEach, describe, expect, it, vi } from "vitest";

import { spawn } from "node:child_process";
import { GP_EXIT_CODES } from "../src/cli/commands/gp-processes.js";
import { run } from "../src/cli/main.js";
import { type RecordedHttp, makeRecorder } from "./helpers/cli-http-recorder.js";
import { captureOutput } from "./helpers/cli-output.js";
import { compileSchemaFile } from "./helpers/schema-file-validator.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

const BASE = "/ogc/processes";
const JOB = `${BASE}/jobs/job-1`;
const OUTPUTS = { buffered: { type: "Polygon", coordinates: [] } };

const validateDocument = compileSchemaFile("schemas/honua-gp-job-output.v1.json");

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

interface ServerScript {
  readonly jobStatus: string;
  readonly synchronous?: boolean;
  readonly acceptedStatus?: string;
  readonly dismissal?: "confirmed" | "missing" | "completed";
}

function processServer(script: ServerScript) {
  return makeRecorder(({ method, path }: RecordedHttp) => {
    if (method === "GET" && path.startsWith(`${BASE}/processes/geometry.buffer`)) {
      return { body: bufferDescription() };
    }
    if (method === "POST" && path === `${BASE}/processes/geometry.buffer/execution`) {
      return script.synchronous
        ? { body: OUTPUTS }
        : { status: 201, body: jobStatusBody(script.acceptedStatus ?? "accepted") };
    }
    if (method === "GET" && path.startsWith(`${JOB}/results`)) return { body: OUTPUTS };
    if (method === "GET" && path.startsWith(JOB)) return { body: jobStatusBody(script.jobStatus) };
    if (method === "DELETE" && path.startsWith(JOB)) return dismissalReply(script);
    return { status: 404, body: { title: `unexpected ${method} ${path}` } };
  });
}

function dismissalReply(script: ServerScript) {
  if (script.dismissal === "missing") return { status: 404, body: { title: "Job not found" } };
  if (script.dismissal === "completed") return { status: 409, body: { title: "Cannot dismiss completed job" } };
  return { body: { jobID: "job-1", status: "dismissed" } };
}

function bufferDescription() {
  return {
    id: "geometry.buffer",
    version: "1.0.0",
    jobControlOptions: ["async-execute", "sync-execute", "dismiss"],
    inputs: { geometry: { minOccurs: 1 }, distance: { minOccurs: 1 }, units: { minOccurs: 0 } },
    outputs: { buffered: {} },
  };
}

function jobStatusBody(status: string) {
  return {
    jobID: "job-1",
    processID: "geometry.buffer",
    status,
    progress: status === "running" ? 40 : 100,
    ...(status === "failed" ? { message: "Distance must be positive" } : {}),
  };
}

const VALID_INPUTS = ["--input", 'geometry={"type":"Point","coordinates":[-157.85,21.3]}', "--input", "distance=100"];

async function gp(args: string[], script: ServerScript) {
  const server = processServer(script);
  vi.stubGlobal("fetch", server.fetchFn);
  const output = captureOutput();
  const code = await run(["gp", ...args, "--json", "--base-url", "https://gp.test"]);
  output.restore();
  const document = output.stdout() ? JSON.parse(output.stdout()) : undefined;
  if (document) expect(validateDocument(document), JSON.stringify(validateDocument.errors)).toBe(true);
  return { code, document, stderr: output.stderr(), requests: server.requests };
}

describe("honua gp execute", () => {
  it("submits validated inputs, waits, and prints the actual result", async () => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS, "--wait"], { jobStatus: "successful" });
    expect(result.code).toBe(0);
    expect(result.document).toMatchObject({ verb: "execute", jobId: "job-1", outcome: "successful", outputs: OUTPUTS });
    const submitted = result.requests.find(({ method }) => method === "POST")?.body as { inputs: unknown };
    expect(submitted.inputs).toEqual({ geometry: { type: "Point", coordinates: [-157.85, 21.3] }, distance: 100 });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("returns the accepted job without waiting", async () => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS, "--mode", "async"], {
      jobStatus: "running",
    });
    expect(result.code).toBe(0);
    expect(result.document).toMatchObject({ jobId: "job-1", status: "accepted", outcome: "accepted" });
  });

  it("reads a synchronous result document as a successful run with no job id", async () => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS, "--mode", "sync"], {
      jobStatus: "successful",
      synchronous: true,
    });
    expect(result.code).toBe(0);
    expect(result.document).toMatchObject({ outcome: "successful", outputs: OUTPUTS });
    expect(result.document.jobId).toBeUndefined();
  });
});

describe("honua gp execute refusals and failures", () => {
  it("reports a failed job as failure, with the server's error", async () => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS, "--wait"], { jobStatus: "failed" });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document).toMatchObject({ outcome: "failed", status: "failed" });
    expect(result.document.error.message).toContain("Distance must be positive");
    expect(result.document.outputs).toBeUndefined();
  });

  it("refuses unknown and missing inputs before anything is submitted", async () => {
    const args = ["execute", "geometry.buffer", "--input", "distance=100", "--input", "colour=red"];
    const result = await gp(args, { jobStatus: "successful" });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("unknown input(s) colour");
    expect(result.stderr).toContain("missing required input(s) geometry");
    expect(result.requests.some(({ method }) => method === "POST")).toBe(false);
  });

  it.each([
    [["--inputs", "[1,2]"], "JSON object"],
    [["--input", "=5"], "<name>=<value>"],
    [["--mode", "eventually"], "--mode"],
    [["--timeout-ms", "-3"], "--timeout-ms"],
  ])("rejects malformed flags %j", async (flags, message) => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS, "--wait", ...flags], {
      jobStatus: "successful",
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.requests.some(({ method }) => method === "POST")).toBe(false);
  });
});

describe("honua gp deadline versus caller cancellation", () => {
  it("exits 124 when the deadline passes and leaves the job running", async () => {
    const result = await gp(["job", "results", "job-1", "--timeout-ms", "30"], { jobStatus: "running" });
    expect(result.code).toBe(GP_EXIT_CODES.timeout);
    expect(result.document).toMatchObject({ verb: "results", outcome: "timeout", status: "running" });
    expect(result.requests.some(({ method }) => method === "DELETE")).toBe(false);
    expect(result.stderr).toContain("honua gp job cancel job-1 --yes");
  });

  it("exits 130 when the caller interrupts the wait", async () => {
    setTimeout(() => process.emit("SIGINT"), 20);
    const result = await gp(["job", "results", "job-1", "--timeout-ms", "60000"], { jobStatus: "running" });
    expect(result.code).toBe(GP_EXIT_CODES.interrupted);
    expect(result.document).toMatchObject({ outcome: "interrupted", status: "running" });
    expect(process.listenerCount("SIGINT")).toBe(0);
  });

  it("aborts a hanging in-flight GP status request at the deadline without dismissing the job", async () => {
    await assertGpDeadlineAbortsFetch("status");
  });

  it("aborts a hanging in-flight GP results request at the deadline without dismissing the job", async () => {
    await assertGpDeadlineAbortsFetch("results");
  });
});

function createGpHangingFetch(hangOn: "status" | "results", methods: string[], onAbort: () => void): typeof fetch {
  return (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    methods.push((init?.method ?? "GET").toUpperCase());
    const shouldHang =
      (hangOn === "status" && url.pathname.endsWith("/jobs/job-1")) ||
      (hangOn === "results" && url.pathname.endsWith("/jobs/job-1/results"));
    if (!shouldHang && url.pathname.endsWith("/jobs/job-1")) {
      return Promise.resolve(
        new Response(JSON.stringify(jobStatusBody("successful")), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }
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

async function assertGpDeadlineAbortsFetch(hangOn: "status" | "results"): Promise<void> {
  const methods: string[] = [];
  let aborted = false;
  vi.useFakeTimers();
  vi.stubGlobal(
    "fetch",
    createGpHangingFetch(hangOn, methods, () => {
      aborted = true;
    }),
  );
  const output = captureOutput();
  try {
    const runPromise = run([
      "gp",
      "job",
      "results",
      "job-1",
      "--timeout-ms",
      "150",
      "--json",
      "--base-url",
      "https://gp.test",
    ]);
    await vi.advanceTimersByTimeAsync(150);
    const code = await runPromise;

    expect(code, hangOn).toBe(GP_EXIT_CODES.timeout);
    expect(aborted, hangOn).toBe(true);
    expect(methods, hangOn).not.toContain("DELETE");
    expect(JSON.parse(output.stdout()), hangOn).toMatchObject({ verb: "results", outcome: "timeout" });
  } finally {
    output.restore();
    vi.useRealTimers();
  }
}

describe("honua gp job", () => {
  it("reports status and progress", async () => {
    const result = await gp(["job", "status", "job-1"], { jobStatus: "running" });
    expect(result.code).toBe(0);
    expect(result.document).toMatchObject({ verb: "status", status: "running", progress: { percent: 40 } });
  });

  it("dismisses only with --yes", async () => {
    const refused = await gp(["job", "cancel", "job-1"], { jobStatus: "running" });
    expect(refused.code).toBe(2);
    expect(refused.requests).toHaveLength(0);
    const explicitFalse = await gp(["job", "cancel", "job-1", "--yes=off"], { jobStatus: "running" });
    expect(explicitFalse.code).toBe(2);
    expect(explicitFalse.requests).toHaveLength(0);
    const cancelled = await gp(["job", "cancel", "job-1", "--yes"], { jobStatus: "running" });
    expect(cancelled.code).toBe(0);
    expect(cancelled.document).toMatchObject({ verb: "cancel", status: "dismissed", outcome: "dismissed" });
  });

  it("treats a dismissed job as failure when waiting for results", async () => {
    const result = await gp(["job", "results", "job-1"], { jobStatus: "dismissed" });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document.outcome).toBe("dismissed");
  });
});

describe("honua gp unconfirmed outcomes", () => {
  it("exits nonzero when the server does not confirm a dismissal", async () => {
    const result = await gp(["job", "cancel", "job-1", "--yes"], { jobStatus: "running", dismissal: "missing" });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document).toMatchObject({ verb: "cancel", outcome: "accepted" });
    expect(result.stderr).toContain("not confirmed");
  });

  it("reports an execution that is already failed with the server's error", async () => {
    const result = await gp(["execute", "geometry.buffer", ...VALID_INPUTS], {
      jobStatus: "failed",
      acceptedStatus: "failed",
    });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document).toMatchObject({ outcome: "failed", error: { message: expect.any(String) } });
  });

  it("exits nonzero when cancelling a job that had already finished", async () => {
    const result = await gp(["job", "cancel", "job-1", "--yes"], { jobStatus: "successful", dismissal: "completed" });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document).toMatchObject({ verb: "cancel", outcome: "successful" });
    expect(result.stderr).toContain("nothing was dismissed");
  });

  it("carries the server's error when status reports a failed job", async () => {
    const result = await gp(["job", "status", "job-1"], { jobStatus: "failed" });
    expect(result.code).toBe(GP_EXIT_CODES.failed);
    expect(result.document.error.message).toContain("Distance must be positive");
  });
});
