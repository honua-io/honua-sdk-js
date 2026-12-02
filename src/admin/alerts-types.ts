import type { AdminOperationRequest, AdminOperationResult } from "../control-plane/admin-client.js";
import type { components } from "../control-plane/generated/admin-api.js";

export type AdminAlertsOperationId =
  | "listAlertZones"
  | "getAlertZone"
  | "createAlertZone"
  | "updateAlertZone"
  | "deleteAlertZone"
  | "listAlertRules"
  | "getAlertRule"
  | "createAlertRule"
  | "updateAlertRule"
  | "deleteAlertRule"
  | "testAlertRule"
  | "setAlertRuleEnabled"
  | "getAlertRuleHealth"
  | "listAlertRuleEvents"
  | "redriveAlertDeadLetters"
  | "listObservabilityAlerts"
  | "getObservabilityAlert"
  | "acknowledgeObservabilityAlert"
  | "suppressObservabilityAlert"
  | "resolveObservabilityAlert";

/** Structural subset of `HonuaAdminClient` used by {@link HonuaAdminAlertsClient}. */
export interface AdminAlertsOperationCaller {
  call<Id extends AdminAlertsOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>>;
}

export type AdminAlertZoneRequest = components["schemas"]["AlertZoneRequest"];
export type AdminAlertZone = components["schemas"]["AlertZoneResponse"];
export type AdminAlertRuleRequest = components["schemas"]["AlertRuleRequest"];
export type AdminAlertRule = components["schemas"]["AlertRuleResponse"];
export type AdminAlertRuleTestRequest = components["schemas"]["AlertRuleTestRequest"];
export type AdminAlertRuleTestResult = components["schemas"]["AlertRuleTestResponse"];
export type AdminAlertRuleHealth = components["schemas"]["AlertRuleHealthResponse"];
export type AdminAlertRuleEventPage = components["schemas"]["AlertsRuleEventPage"];
export type AdminAlertDispatchRedriveResult = components["schemas"]["AlertsDispatchRedriveResult"];
export type AdminObservabilityAlertEvent = components["schemas"]["ObservabilityAlertEvent"];
export type AdminObservabilityAlertEventPage = components["schemas"]["ObservabilityAlertEventPage"];
export type AdminObservabilityAlertAcknowledgeRequest = components["schemas"]["ObservabilityAlertAcknowledgeBody"];
export type AdminObservabilityAlertSuppressRequest = components["schemas"]["ObservabilityAlertSuppressBody"];
export type AdminObservabilityAlertResolveRequest = components["schemas"]["ObservabilityAlertResolveBody"];

export interface ListAdminAlertZonesOptions {
  readonly serviceId?: string;
  readonly signal?: AbortSignal;
}

export interface ListAdminAlertRulesOptions {
  readonly serviceId?: string;
  readonly layerId?: number;
  readonly signal?: AbortSignal;
}

export interface SetAdminAlertRuleEnabledOptions {
  readonly enabled: boolean;
  readonly signal?: AbortSignal;
}

export interface ListAdminAlertRuleEventsOptions {
  readonly before?: string;
  readonly limit?: number;
  readonly status?: string;
  readonly signal?: AbortSignal;
}

export interface RedriveAdminAlertDeadLettersOptions {
  readonly maxCount?: number;
  readonly signal?: AbortSignal;
}

export interface ListAdminObservabilityAlertsOptions {
  readonly cursor?: string;
  readonly from?: string;
  readonly to?: string;
  readonly incidentStatus?: string;
  readonly lifecycleStatus?: string;
  readonly severity?: string;
  readonly serviceId?: string;
  readonly layerId?: number;
  readonly ruleId?: number;
  readonly objectId?: number;
  readonly pageSize?: number;
  readonly signal?: AbortSignal;
}
