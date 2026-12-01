import { expect, it, vi } from "vitest";
import { HonuaHttpError, HonuaTimeoutError } from "../src/core/errors.js";
import {
  VersionManagementClient,
  type VersionManagementTransport,
  createVersionManagementClient,
} from "../src/core/version-management.js";

interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
}

function createMockTransport(handler: (req: RecordedRequest) => Response | Promise<Response>) {
  const requests: RecordedRequest[] = [];
  const transport: VersionManagementTransport = {
    pipelineFetch: vi.fn(async (method, path, init) => {
      const req: RecordedRequest = {
        method,
        path,
        body: typeof init?.body === "string" ? init.body : undefined,
      };
      requests.push(req);
      return handler(req);
    }),
  };
  return { transport, requests };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const SAMPLE_GUID = "{11111111-2222-3333-4444-555555555555}";

it("reads service info, lists versions, and queries versionInfos with ownerFilter", async () => {
  const { transport, requests } = createMockTransport((req) => {
    if (req.path.endsWith("/VersionManagementServer?f=json")) {
      return jsonResponse({ defaultVersionName: "sde.DEFAULT", defaultVersionGuid: SAMPLE_GUID, capabilities: {} });
    }
    if (req.path.includes("/versionInfos")) {
      return jsonResponse({ success: true, versions: [{ versionName: "alice.v1", versionGuid: SAMPLE_GUID }] });
    }
    if (req.path.includes("/versions/")) {
      return jsonResponse({ versionGuid: SAMPLE_GUID, versionName: "alice.v1", owner: "alice", access: "private" });
    }
    return jsonResponse({ versions: [{ versionGuid: SAMPLE_GUID, versionName: "alice.v1" }] });
  });
  const client = createVersionManagementClient(transport, { serviceId: "parcels" });
  const info = await client.getServiceInfo();
  const list = await client.listVersions();
  const infos = await client.getVersionInfos({ ownerFilter: "alice" });
  const single = await client.getVersion(SAMPLE_GUID);
  expect(info.defaultVersionName).toBe("sde.DEFAULT");
  expect(list.versions).toHaveLength(1);
  expect(infos.versions[0]?.versionName).toBe("alice.v1");
  expect(single.owner).toBe("alice");
  expect(requests[2]?.path).toContain("ownerFilter=alice");
});

it("creates, alters, and deletes branch versions via form-encoded POST routes", async () => {
  const { transport, requests } = createMockTransport((req) => {
    if (req.path.endsWith("/create")) {
      return jsonResponse({ success: true, versionInfo: { versionGuid: SAMPLE_GUID, versionName: "editor.v2" } });
    }
    return jsonResponse({ success: true, moment: 1700000000 });
  });
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  const created = await client.createVersion({
    versionName: "v2",
    accessPermission: "protected",
    description: "Field edits",
  });
  const altered = await client.alterVersion(SAMPLE_GUID, { description: "Reviewed" });
  const deletedByGuid = await client.deleteVersion(SAMPLE_GUID);
  const deletedByName = await client.deleteVersionByName("editor.v2");
  expect(created.versionInfo.versionName).toBe("editor.v2");
  expect(altered.moment).toBe(1700000000);
  expect(deletedByGuid.success).toBe(true);
  expect(deletedByName.success).toBe(true);
  expect(requests[0]?.body).toContain("versionName=v2");
  expect(requests[0]?.body).toContain("accessPermission=protected");
  expect(requests[3]?.path).toBe("/rest/services/parcels/VersionManagementServer/delete");
});

it("reconciles synchronously, inspects conflicts, resolves them, and posts", async () => {
  const { transport, requests } = createMockTransport((req) => {
    if (req.path.endsWith("/reconcile")) {
      return jsonResponse({
        success: true,
        hasConflicts: true,
        canPost: false,
        conflicts: [{ layerId: 0, objectId: 7 }],
      });
    }
    if (req.path.includes("/inspectConflicts")) {
      return jsonResponse({ success: true, hasConflicts: true, conflicts: [{ layerId: 0, objectId: 7 }] });
    }
    if (req.path.endsWith("/resolveConflicts")) {
      return jsonResponse({ success: true, resolved: 1, remaining: 0, canPost: true });
    }
    return jsonResponse({ success: true, appliedChanges: 3, serverGeneration: 42, blockedByConflicts: false });
  });
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  const reconciled = await client.reconcile(SAMPLE_GUID, {
    conflictResolution: "none",
    conflictDetection: "byAttribute",
    abortIfConflicts: true,
  });
  const conflicts = await client.inspectConflicts(SAMPLE_GUID);
  const resolved = await client.resolveConflicts(SAMPLE_GUID, [{ layerId: 0, objectId: 7, choice: "version" }]);
  const posted = await client.post(SAMPLE_GUID);
  expect(reconciled.mode).toBe("sync");
  expect(conflicts.hasConflicts).toBe(true);
  expect(resolved.canPost).toBe(true);
  expect(posted.mode === "sync" && posted.result.serverGeneration).toBe(42);
  expect(requests[2]?.body).toContain(
    encodeURIComponent(JSON.stringify([{ layerId: 0, objectId: 7, choice: "version" }])),
  );
});

it("handles HTTP 202 async reconcile/post jobs and polls to terminal status", async () => {
  let polls = 0;
  const { transport } = createMockTransport((req) => {
    if (req.path.endsWith("/reconcile") || req.path.endsWith("/post")) {
      return jsonResponse(
        { success: true, jobId: "job-9", kind: "reconcile", status: "pending", statusUrl: "/jobs/job-9" },
        202,
      );
    }
    polls++;
    const status = polls >= 2 ? "succeeded" : "running";
    return jsonResponse({
      success: true,
      jobId: "job-9",
      kind: "reconcile",
      status,
      statusUrl: "/jobs/job-9",
      canPost: true,
    });
  });
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  const rec = await client.reconcile(SAMPLE_GUID, { async: true });
  expect(rec.mode).toBe("async");
  const finalJob = await client.pollJob(SAMPLE_GUID, "job-9", { pollIntervalMs: 1, maxWaitMs: 5_000 });
  expect(finalJob.status).toBe("succeeded");
  expect(polls).toBe(2);
  const asyncPost = await client.post(SAMPLE_GUID, { async: true });
  expect(asyncPost.mode).toBe("async");
});

it("manages async-disposable read and edit sessions with retryable teardown", async () => {
  let stopAttempts = 0;
  const { transport, requests } = createMockTransport((req) => {
    if (req.path.endsWith("/stopEditing")) {
      stopAttempts++;
      if (stopAttempts === 1) throw new HonuaHttpError(503, "Transient unavailable", null);
    }
    return jsonResponse({ success: true, moment: 99 });
  });
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  const readSession = await client.openReadSession(SAMPLE_GUID);
  expect(readSession.moment).toBe(99);
  await readSession[Symbol.asyncDispose]();
  await readSession.close();
  expect(readSession.isClosed).toBe(true);

  const editSession = await client.openEditSession(SAMPLE_GUID, { maxTeardownAttempts: 2, teardownRetryDelayMs: 1 });
  await editSession[Symbol.asyncDispose]();
  expect(editSession.isClosed).toBe(true);
  expect(stopAttempts).toBe(2);
  expect(requests.filter((r) => r.path.endsWith("/stopReading"))).toHaveLength(1);
});

it("validates teardown options before acquiring a session and enforces pollJob maxWaitMs", async () => {
  const { transport, requests } = createMockTransport(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return jsonResponse({ success: true, jobId: "job-slow", kind: "reconcile", status: "succeeded", statusUrl: "/j" });
  });
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  await expect(client.openEditSession(SAMPLE_GUID, { maxTeardownAttempts: -1 })).rejects.toThrow(RangeError);
  expect(requests).toHaveLength(0);
  await expect(client.pollJob(SAMPLE_GUID, "job-slow", { maxWaitMs: 10, pollIntervalMs: 5 })).rejects.toThrow(
    HonuaTimeoutError,
  );
});

it("surfaces GeoServices JSON error envelopes as HonuaHttpError", async () => {
  const { transport } = createMockTransport(() =>
    jsonResponse({ error: { code: 409, message: "Version is locked", details: ["Reconcile in progress"] } }),
  );
  const client = new VersionManagementClient(transport, { serviceId: "parcels" });
  await expect(client.startEditing(SAMPLE_GUID)).rejects.toThrow(HonuaHttpError);
});
