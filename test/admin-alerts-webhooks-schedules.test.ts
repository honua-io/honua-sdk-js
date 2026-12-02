import { expect, it, vi } from "vitest";
import {
  createAdminAlertsClient,
  createAdminClient,
  createAdminSchedulesClient,
  createAdminWebhookChannelsClient,
} from "../src/admin/index.js";

interface RecordedFetch {
  readonly method: string;
  readonly url: string;
  readonly body?: string;
}

function createRecordedAdminClient(handler: (req: RecordedFetch) => Response) {
  const calls: RecordedFetch[] = [];
  const fetchFn: typeof fetch = vi.fn(async (input, init) => {
    const req: RecordedFetch = {
      method: init?.method ?? "GET",
      url: typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url,
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(req);
    return handler(req);
  });
  const admin = createAdminClient({ baseUrl: "https://honua.example", adminKey: "test-key", fetchFn });
  return { admin, calls };
}

function jsonResponse(payload: unknown, status = 200): Response {
  if (status === 204) return new Response(null, { status: 204 });
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

it("manages alert zones CRUD", async () => {
  const { admin } = createRecordedAdminClient((req) => {
    const isList = req.method === "GET" && !req.url.endsWith("/1");
    return jsonResponse({
      success: true,
      data: isList ? [{ zoneId: 1, zoneName: "Harbor" }] : { zoneId: 1, zoneName: "Harbor" },
    });
  });
  const alerts = createAdminAlertsClient(admin);
  expect((await alerts.listZones({ serviceId: "fleet" }))[0]?.zoneName).toBe("Harbor");
  expect((await alerts.createZone({ serviceId: "fleet", zoneName: "Harbor" })).zoneId).toBe(1);
  expect((await alerts.updateZone(1, { serviceId: "fleet", zoneName: "Harbor" })).zoneId).toBe(1);
  await alerts.deleteZone(1);
});

it("manages alert rules, testing, health, events, and dead-letter redrive", async () => {
  const { admin, calls } = createRecordedAdminClient((req) => {
    if (req.url.includes("/rules/test"))
      return jsonResponse({ success: true, data: { isValid: true, errors: [], warnings: [], deliveryChannels: [] } });
    if (req.url.includes("/health"))
      return jsonResponse({ success: true, data: { ruleId: 5, activeIncidentCount: 2 } });
    if (req.url.includes("/events")) return jsonResponse({ success: true, data: { items: [], nextCursor: null } });
    if (req.url.includes("/redrive")) return jsonResponse({ success: true, data: { redriven: 4 } });
    const isList = req.method === "GET" && !req.url.endsWith("/5");
    return jsonResponse({
      success: true,
      data: isList ? [{ ruleId: 5, ruleName: "Entry" }] : { ruleId: 5, ruleName: "Entry", isActive: false },
    });
  });
  const alerts = createAdminAlertsClient(admin);
  expect((await alerts.listRules({ serviceId: "fleet", layerId: 0 }))[0]?.ruleId).toBe(5);
  expect(
    (await alerts.testRule({ rule: { serviceId: "fleet", layerId: 0, ruleName: "Entry", triggerType: "enter" } }))
      .isValid,
  ).toBe(true);
  expect((await alerts.setRuleEnabled(5, { enabled: false })).isActive).toBe(false);
  expect((await alerts.getRuleHealth(5)).activeIncidentCount).toBe(2);
  expect((await alerts.listRuleEvents(5, { limit: 25 })).items).toEqual([]);
  expect((await alerts.redriveDeadLetters({ maxCount: 100 })).redriven).toBe(4);
  expect(calls.some((c) => c.url.includes("/alerts/dispatch/redrive?maxCount=100"))).toBe(true);
});

it("lists and transitions observability alerts", async () => {
  const { admin, calls } = createRecordedAdminClient((req) => {
    if (req.url.endsWith("/observability/alerts?severity=Critical")) {
      return jsonResponse({ items: [{ eventId: 44, severity: "Critical" }], nextCursor: null });
    }
    return jsonResponse({ eventId: 44, lifecycleStatus: "Resolved" });
  });
  const alerts = createAdminAlertsClient(admin);
  const page = await alerts.listObservabilityAlerts({ severity: "Critical" });
  expect(page.items?.[0]?.eventId).toBe(44);
  await alerts.getObservabilityAlert(44);
  await alerts.acknowledgeObservabilityAlert(44, { note: "Investigating" });
  await alerts.suppressObservabilityAlert(44, { note: "Maintenance", suppressUntil: "2026-12-02T00:00:00Z" });
  const resolved = await alerts.resolveObservabilityAlert(44, { note: "Cleared" });
  expect(resolved.lifecycleStatus).toBe("Resolved");
  expect(calls.map((c) => new URL(c.url).pathname)).toContain("/api/v1/admin/observability/alerts/44/suppress");
});

it("lists, gets, pauses, and resumes webhook and alert delivery channels", async () => {
  const { admin, calls } = createRecordedAdminClient((req) => {
    if (req.method === "GET") {
      return jsonResponse({
        success: true,
        data: [
          { channel: "webhook", paused: false },
          { channel: "slack", paused: true },
        ],
      });
    }
    const paused = req.url.endsWith("/pause");
    return jsonResponse({ success: true, data: { channel: "webhook", paused } });
  });
  const channels = createAdminWebhookChannelsClient(admin);
  expect(await channels.listChannels()).toHaveLength(2);
  expect((await channels.getChannel("slack"))?.paused).toBe(true);
  expect((await channels.pauseChannel("webhook")).paused).toBe(true);
  expect((await channels.resumeChannel("webhook")).paused).toBe(false);
  expect(calls.map((c) => new URL(c.url).pathname)).toContain("/api/v1/admin/alerts/channels/webhook/pause");
  await expect(channels.pauseChannel("invalid" as "webhook")).rejects.toThrow(RangeError);
});

it("manages scheduled share exports and run history", async () => {
  const { admin, calls } = createRecordedAdminClient((req) => {
    if (req.method === "DELETE") return jsonResponse(null, 204);
    if (req.url.endsWith("/trigger"))
      return jsonResponse({ runId: "run-1", exportId: "exp-1", status: "Pending" }, 202);
    if (req.url.endsWith("/runs")) return jsonResponse({ items: [{ runId: "run-1", exportId: "exp-1" }] });
    if (req.url.endsWith("/runs/run-1"))
      return jsonResponse({ runId: "run-1", exportId: "exp-1", status: "Succeeded" });
    if (req.method === "GET" && req.url.includes("/share/exports?")) {
      return jsonResponse({ items: [{ exportId: "exp-1", scheduleState: "Active" }] });
    }
    return jsonResponse(
      { exportId: "exp-1", scheduleState: req.url.endsWith("/pause") ? "Paused" : "Active" },
      req.method === "POST" && req.url.endsWith("/share/exports") ? 201 : 200,
    );
  });
  const schedules = createAdminSchedulesClient(admin);
  expect((await schedules.listExports({ scheduleState: "Active" })).items?.[0]?.exportId).toBe("exp-1");
  const created = await schedules.createExport({
    serviceName: "parcels",
    serviceLayerIndex: 0,
    destinationType: "S3",
    destinationConfig: { bucket: "exports" },
    format: "geoparquet",
    schedule: "0 0 * * *",
  });
  expect(created.exportId).toBe("exp-1");
  expect((await schedules.triggerExport("exp-1")).runId).toBe("run-1");
  expect((await schedules.pauseExport("exp-1")).scheduleState).toBe("Paused");
  expect((await schedules.resumeExport("exp-1")).scheduleState).toBe("Active");
  expect((await schedules.listExportRuns("exp-1")).items?.[0]?.runId).toBe("run-1");
  expect((await schedules.getExportRun("exp-1", "run-1")).status).toBe("Succeeded");
  await schedules.deleteExport("exp-1");
  expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith("/share/exports/exp-1"))).toBe(true);
});
