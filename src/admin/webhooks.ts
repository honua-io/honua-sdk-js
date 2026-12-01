import type { AdminOperationRequest, AdminOperationResult } from "../control-plane/admin-client.js";
import type { components } from "../control-plane/generated/admin-api.js";

export type AdminWebhookChannelOperationId = "listAlertChannelStates" | "pauseAlertChannel" | "resumeAlertChannel";

/** Canonical delivery channels managed by `/api/v1/admin/alerts/channels`. */
export const ADMIN_ALERT_CHANNELS = [
  "webhook",
  "websocket",
  "email",
  "digest",
  "aws_sns",
  "azure_eventgrid",
  "slack",
  "microsoft_teams",
  "aws_sqs",
  "azure_eventhub",
] as const;

export type AdminAlertChannelName = (typeof ADMIN_ALERT_CHANNELS)[number];

export type AdminAlertChannelState = components["schemas"]["AlertsChannelState"];

/** Structural subset of `HonuaAdminClient` used by {@link HonuaAdminWebhookChannelsClient}. */
export interface AdminWebhookChannelsOperationCaller {
  call<Id extends AdminWebhookChannelOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>>;
}

const CHANNEL_SET: ReadonlySet<string> = new Set(ADMIN_ALERT_CHANNELS);

/** Control-plane client for `/api/v1/admin/alerts/channels` webhook and delivery channel controls. */
export class HonuaAdminWebhookChannelsClient {
  public constructor(private readonly client: AdminWebhookChannelsOperationCaller) {}

  /** List runtime states for all configured alert delivery channels (`GET /api/v1/admin/alerts/channels`). */
  public async listChannels(signal?: AbortSignal): Promise<readonly AdminAlertChannelState[]> {
    const { data } = await this.client.call("listAlertChannelStates", { signal });
    return Object.freeze([...(data?.data ?? [])]);
  }

  /** Fetch the runtime state for a single alert delivery channel by canonical name. */
  public async getChannel(
    channel: AdminAlertChannelName,
    signal?: AbortSignal,
  ): Promise<AdminAlertChannelState | undefined> {
    const normalized = validateChannel(channel);
    const channels = await this.listChannels(signal);
    return channels.find((entry) => entry.channel === normalized);
  }

  /** Pause dispatch for a delivery channel (`POST /api/v1/admin/alerts/channels/{channel}/pause`). */
  public async pauseChannel(channel: AdminAlertChannelName, signal?: AbortSignal): Promise<AdminAlertChannelState> {
    const normalized = validateChannel(channel);
    const { data } = await this.client.call("pauseAlertChannel", { path: { channel: normalized }, signal });
    if (!data?.data) throw new Error("Admin operation pauseAlertChannel returned an empty response envelope.");
    return data.data;
  }

  /** Resume dispatch for a paused delivery channel (`POST /api/v1/admin/alerts/channels/{channel}/resume`). */
  public async resumeChannel(channel: AdminAlertChannelName, signal?: AbortSignal): Promise<AdminAlertChannelState> {
    const normalized = validateChannel(channel);
    const { data } = await this.client.call("resumeAlertChannel", { path: { channel: normalized }, signal });
    if (!data?.data) throw new Error("Admin operation resumeAlertChannel returned an empty response envelope.");
    return data.data;
  }
}

/** Create a {@link HonuaAdminWebhookChannelsClient} over a `HonuaAdminClient`. */
export function createAdminWebhookChannelsClient(
  client: AdminWebhookChannelsOperationCaller,
): HonuaAdminWebhookChannelsClient {
  return new HonuaAdminWebhookChannelsClient(client);
}

function validateChannel(channel: AdminAlertChannelName): AdminAlertChannelName {
  if (!CHANNEL_SET.has(channel)) {
    throw new RangeError(`Unsupported alert channel "${String(channel)}".`);
  }
  return channel;
}
