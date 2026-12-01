import type {
  AdminAlertDispatchRedriveResult,
  AdminAlertRule,
  AdminAlertRuleEventPage,
  AdminAlertRuleHealth,
  AdminAlertRuleRequest,
  AdminAlertRuleTestRequest,
  AdminAlertRuleTestResult,
  AdminAlertZone,
  AdminAlertZoneRequest,
  AdminAlertsOperationCaller,
  AdminObservabilityAlertAcknowledgeRequest,
  AdminObservabilityAlertEvent,
  AdminObservabilityAlertEventPage,
  AdminObservabilityAlertResolveRequest,
  AdminObservabilityAlertSuppressRequest,
  ListAdminAlertRuleEventsOptions,
  ListAdminAlertRulesOptions,
  ListAdminAlertZonesOptions,
  ListAdminObservabilityAlertsOptions,
  RedriveAdminAlertDeadLettersOptions,
  SetAdminAlertRuleEnabledOptions,
} from "./alerts-types.js";

export type * from "./alerts-types.js";

/** Control-plane client for `/api/v1/admin/alerts` and `/api/v1/admin/observability/alerts`. */
export class HonuaAdminAlertsClient {
  public constructor(private readonly client: AdminAlertsOperationCaller) {}

  /** List geofence alert zones (`GET /api/v1/admin/alerts/zones`). */
  public async listZones(options: ListAdminAlertZonesOptions = {}): Promise<readonly AdminAlertZone[]> {
    const query = options.serviceId ? { serviceId: options.serviceId } : undefined;
    const { data } = await this.client.call("listAlertZones", { query, signal: options.signal });
    return unwrapArray(data, "listAlertZones");
  }

  /** Fetch a single alert zone (`GET /api/v1/admin/alerts/zones/{zoneId}`). */
  public async getZone(zoneId: number, signal?: AbortSignal): Promise<AdminAlertZone> {
    const id = positiveInt(zoneId, "zoneId");
    const { data } = await this.client.call("getAlertZone", { path: { zoneId: id }, signal });
    return unwrapItem(data, "getAlertZone");
  }

  /** Create a geofence alert zone (`POST /api/v1/admin/alerts/zones`). */
  public async createZone(request: AdminAlertZoneRequest, signal?: AbortSignal): Promise<AdminAlertZone> {
    const { data } = await this.client.call("createAlertZone", { body: request, signal });
    return unwrapItem(data, "createAlertZone");
  }

  /** Update a geofence alert zone (`PUT /api/v1/admin/alerts/zones/{zoneId}`). */
  public async updateZone(
    zoneId: number,
    request: AdminAlertZoneRequest,
    signal?: AbortSignal,
  ): Promise<AdminAlertZone> {
    const id = positiveInt(zoneId, "zoneId");
    const { data } = await this.client.call("updateAlertZone", { path: { zoneId: id }, body: request, signal });
    return unwrapItem(data, "updateAlertZone");
  }

  /** Delete a geofence alert zone (`DELETE /api/v1/admin/alerts/zones/{zoneId}`). */
  public async deleteZone(zoneId: number, signal?: AbortSignal): Promise<void> {
    const id = positiveInt(zoneId, "zoneId");
    await this.client.call("deleteAlertZone", { path: { zoneId: id }, signal });
  }

  /** List alert rules (`GET /api/v1/admin/alerts/rules`). */
  public async listRules(options: ListAdminAlertRulesOptions = {}): Promise<readonly AdminAlertRule[]> {
    const query = compactQuery({ serviceId: options.serviceId, layerId: options.layerId });
    const { data } = await this.client.call("listAlertRules", { query, signal: options.signal });
    return unwrapArray(data, "listAlertRules");
  }

  /** Fetch a single alert rule (`GET /api/v1/admin/alerts/rules/{ruleId}`). */
  public async getRule(ruleId: number, signal?: AbortSignal): Promise<AdminAlertRule> {
    const id = positiveInt(ruleId, "ruleId");
    const { data } = await this.client.call("getAlertRule", { path: { ruleId: id }, signal });
    return unwrapItem(data, "getAlertRule");
  }

  /** Create an alert rule (`POST /api/v1/admin/alerts/rules`). */
  public async createRule(request: AdminAlertRuleRequest, signal?: AbortSignal): Promise<AdminAlertRule> {
    const { data } = await this.client.call("createAlertRule", { body: request, signal });
    return unwrapItem(data, "createAlertRule");
  }

  /** Update an alert rule (`PUT /api/v1/admin/alerts/rules/{ruleId}`). */
  public async updateRule(
    ruleId: number,
    request: AdminAlertRuleRequest,
    signal?: AbortSignal,
  ): Promise<AdminAlertRule> {
    const id = positiveInt(ruleId, "ruleId");
    const { data } = await this.client.call("updateAlertRule", { path: { ruleId: id }, body: request, signal });
    return unwrapItem(data, "updateAlertRule");
  }

  /** Delete an alert rule (`DELETE /api/v1/admin/alerts/rules/{ruleId}`). */
  public async deleteRule(ruleId: number, signal?: AbortSignal): Promise<void> {
    const id = positiveInt(ruleId, "ruleId");
    await this.client.call("deleteAlertRule", { path: { ruleId: id }, signal });
  }

  /** Validate an alert rule without persisting (`POST /api/v1/admin/alerts/rules/test`). */
  public async testRule(request: AdminAlertRuleTestRequest, signal?: AbortSignal): Promise<AdminAlertRuleTestResult> {
    const { data } = await this.client.call("testAlertRule", { body: request, signal });
    return unwrapItem(data, "testAlertRule");
  }

  /** Enable or disable an alert rule (`PUT /api/v1/admin/alerts/rules/{ruleId}/enabled`). */
  public async setRuleEnabled(ruleId: number, options: SetAdminAlertRuleEnabledOptions): Promise<AdminAlertRule> {
    const id = positiveInt(ruleId, "ruleId");
    const { data } = await this.client.call("setAlertRuleEnabled", {
      path: { ruleId: id },
      body: { enabled: options.enabled },
      signal: options.signal,
    });
    return unwrapItem(data, "setAlertRuleEnabled");
  }

  /** Inspect delivery health and recent triggers for a rule (`GET /api/v1/admin/alerts/rules/{ruleId}/health`). */
  public async getRuleHealth(ruleId: number, signal?: AbortSignal): Promise<AdminAlertRuleHealth> {
    const id = positiveInt(ruleId, "ruleId");
    const { data } = await this.client.call("getAlertRuleHealth", { path: { ruleId: id }, signal });
    return unwrapItem(data, "getAlertRuleHealth");
  }

  /** List persisted alert events for a rule (`GET /api/v1/admin/alerts/rules/{ruleId}/events`). */
  public async listRuleEvents(
    ruleId: number,
    options: ListAdminAlertRuleEventsOptions = {},
  ): Promise<AdminAlertRuleEventPage> {
    const id = positiveInt(ruleId, "ruleId");
    const query = compactQuery({ before: options.before, limit: options.limit, status: options.status });
    const { data } = await this.client.call("listAlertRuleEvents", {
      path: { ruleId: id },
      query,
      signal: options.signal,
    });
    return unwrapItem(data, "listAlertRuleEvents");
  }

  /** Re-enqueue dead-lettered alert deliveries (`POST /api/v1/admin/alerts/dispatch/redrive`). */
  public async redriveDeadLetters(
    options: RedriveAdminAlertDeadLettersOptions = {},
  ): Promise<AdminAlertDispatchRedriveResult> {
    const query = options.maxCount !== undefined ? { maxCount: positiveInt(options.maxCount, "maxCount") } : undefined;
    const { data } = await this.client.call("redriveAlertDeadLetters", { query, signal: options.signal });
    return unwrapItem(data, "redriveAlertDeadLetters");
  }

  /** List observability alert events (`GET /api/v1/admin/observability/alerts`). */
  public async listObservabilityAlerts(
    options: ListAdminObservabilityAlertsOptions = {},
  ): Promise<AdminObservabilityAlertEventPage> {
    const query = compactQuery({
      cursor: options.cursor,
      from: options.from,
      to: options.to,
      incidentStatus: options.incidentStatus,
      lifecycleStatus: options.lifecycleStatus,
      severity: options.severity,
      serviceId: options.serviceId,
      layerId: options.layerId,
      ruleId: options.ruleId,
      objectId: options.objectId,
      pageSize: options.pageSize,
    });
    const { data } = await this.client.call("listObservabilityAlerts", { query, signal: options.signal });
    return data;
  }

  /** Fetch a single observability alert event (`GET /api/v1/admin/observability/alerts/{eventId}`). */
  public async getObservabilityAlert(eventId: number, signal?: AbortSignal): Promise<AdminObservabilityAlertEvent> {
    const id = positiveInt(eventId, "eventId");
    const { data } = await this.client.call("getObservabilityAlert", { path: { eventId: id }, signal });
    return data;
  }

  /** Acknowledge an observability alert (`POST /api/v1/admin/observability/alerts/{eventId}/acknowledge`). */
  public async acknowledgeObservabilityAlert(
    eventId: number,
    body?: AdminObservabilityAlertAcknowledgeRequest,
    signal?: AbortSignal,
  ): Promise<AdminObservabilityAlertEvent> {
    const id = positiveInt(eventId, "eventId");
    const { data } = await this.client.call("acknowledgeObservabilityAlert", {
      path: { eventId: id },
      ...(body ? { body } : {}),
      signal,
    });
    return data;
  }

  /** Suppress an observability alert (`POST /api/v1/admin/observability/alerts/{eventId}/suppress`). */
  public async suppressObservabilityAlert(
    eventId: number,
    body: AdminObservabilityAlertSuppressRequest,
    signal?: AbortSignal,
  ): Promise<AdminObservabilityAlertEvent> {
    const id = positiveInt(eventId, "eventId");
    const { data } = await this.client.call("suppressObservabilityAlert", {
      path: { eventId: id },
      body,
      signal,
    });
    return data;
  }

  /** Resolve an observability alert (`POST /api/v1/admin/observability/alerts/{eventId}/resolve`). */
  public async resolveObservabilityAlert(
    eventId: number,
    body?: AdminObservabilityAlertResolveRequest,
    signal?: AbortSignal,
  ): Promise<AdminObservabilityAlertEvent> {
    const id = positiveInt(eventId, "eventId");
    const { data } = await this.client.call("resolveObservabilityAlert", {
      path: { eventId: id },
      ...(body ? { body } : {}),
      signal,
    });
    return data;
  }
}

/** Create a {@link HonuaAdminAlertsClient} over a `HonuaAdminClient`. */
export function createAdminAlertsClient(client: AdminAlertsOperationCaller): HonuaAdminAlertsClient {
  return new HonuaAdminAlertsClient(client);
}

function unwrapItem<T>(envelope: { readonly data?: T } | undefined, operation: string): T {
  if (!envelope || envelope.data === undefined) {
    throw new Error(`Admin operation ${operation} returned an empty response envelope.`);
  }
  return envelope.data;
}

function unwrapArray<T>(envelope: { readonly data?: readonly T[] } | undefined, operation: string): readonly T[] {
  if (!envelope) throw new Error(`Admin operation ${operation} returned an empty response envelope.`);
  return Object.freeze([...(envelope.data ?? [])]);
}

function positiveInt(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive integer.`);
  return value;
}

function compactQuery<T extends Record<string, unknown>>(raw: T): Partial<T> | undefined {
  const entries = Object.entries(raw).filter(([, value]) => value !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as Partial<T>) : undefined;
}
