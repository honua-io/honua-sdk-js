import { environment } from "./environment.js";

interface RequestMatch {
  readonly method?: string;
  readonly path?: string;
  readonly query?: string;
  readonly body?: string;
}

export interface Fault {
  readonly kind: "drop-response" | "respond" | "refuse" | "next-link" | "redirect" | "delay" | "hold";
  readonly times?: number | "until-cleared";
  readonly match?: RequestMatch;
  readonly status?: number;
  readonly body?: unknown;
  readonly milliseconds?: number;
  /** A held reply goes out after the reply to a later request that matches. */
  readonly releaseAfter?: RequestMatch;
}

export interface LoggedRequest {
  readonly event: "request" | "response";
  readonly method: string;
  readonly path: string;
  readonly headerSha256: Readonly<Record<string, string>>;
  readonly credentialIn: readonly string[];
}

export const EDIT_REQUESTS = /\/(?:applyEdits|synchronizeReplica)$/;

async function control(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  if (!response.ok)
    throw new Error(`The fault proxy refused ${init?.method ?? "GET"} ${url}: ${await response.text()}`);
  return response.json();
}

export async function armFault(fault: Fault): Promise<void> {
  await control(`${environment.proxyControlUrl}/faults`, { method: "POST", body: JSON.stringify(fault) });
}

export async function clearFaults(): Promise<void> {
  await control(`${environment.proxyControlUrl}/faults`, { method: "DELETE" });
}

export async function clearLogs(): Promise<void> {
  for (const url of [environment.proxyControlUrl, environment.secondOriginControlUrl]) {
    await control(`${url}/log`, { method: "DELETE" });
  }
}

async function requestsAt(controlUrl: string): Promise<LoggedRequest[]> {
  const entries: LoggedRequest[] = await control(`${controlUrl}/log`);
  return entries.filter(({ event }) => event === "request");
}

export const proxyRequests = () => requestsAt(environment.proxyControlUrl);
export const secondOriginRequests = () => requestsAt(environment.secondOriginControlUrl);

export async function editRequests(): Promise<LoggedRequest[]> {
  return (await proxyRequests()).filter(({ path }) => EDIT_REQUESTS.test(path));
}

export const distinctKeys = (requests: readonly LoggedRequest[]): number =>
  new Set(requests.map(({ headerSha256 }) => headerSha256["idempotency-key"]).filter(Boolean)).size;
