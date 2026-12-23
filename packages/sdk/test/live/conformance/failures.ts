import { type HonuaClient, type HonuaSource, isHonuaError } from "@honua/sdk";
import { filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
import { environment } from "../environment.js";
import { type LoggedRequest, armFault, proxyRequests, secondOriginRequests } from "../fault-proxy.js";
import { openLayer } from "../sources.js";
import { type Scenario, type ScenarioRun, describeError } from "./scenario-run.js";

const MISSING_LAYER = 79999;
const POINTS_LAYER_PATH = /(?<=[/(])72001(?=\/|\)|$)/;
const REFUSED_WITH_SUCCESS_STATUS = {
  error: { code: 500, message: "The database is being restored", details: [] },
};

interface ErrorDocument {
  readonly error?: { readonly message?: string; readonly details?: readonly unknown[] };
  readonly detail?: string;
  readonly title?: string;
}

/** The most specific explanation in a reply: a JSON error document or the trailers of a gRPC-Web reply. */
async function explanationIn(response: Response): Promise<string | undefined> {
  const text = await response.text();
  const grpcMessage = response.headers.get("grpc-message") ?? /grpc-message: ?([^\r\n]+)/i.exec(text)?.[1];
  if (grpcMessage) return decodeURIComponent(grpcMessage);
  try {
    const { error, detail, title } = JSON.parse(text) as ErrorDocument;
    const details = error?.details?.filter((line): line is string => typeof line === "string");
    const explained = details?.filter((line) => !/^(?:CorrelationId|Timestamp):/.test(line));
    return explained?.at(-1) ?? error?.message ?? detail ?? title;
  } catch {
    return undefined;
  }
}

/** Reads through the SDK and keeps what the server answered, to compare it with the error the caller gets. */
function recordingFetch() {
  let last: Response | undefined;
  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit) {
      const response = await fetch(input, init);
      last = response.clone();
      return response;
    },
    explanation: () => (last ? explanationIn(last) : undefined),
  };
}

async function openFailing(run: ScenarioRun, recorder: ReturnType<typeof recordingFetch>) {
  const { failure } = run.parameters;
  const credentials = failure === "bad-token" ? { apiKey: undefined, token: "not-a-valid-token" } : {};
  const client = run.connect({ fetch: recorder.fetch, ...credentials });
  const source = await openLayer({ transport: run.transport, layer: "points_50k", client });
  if (failure !== "missing-layer") return source;
  const { protocol, url = "" } = source;
  return client.open({ protocol, url: url.replace(POINTS_LAYER_PATH, String(MISSING_LAYER)) });
}

export const explainFailures: Scenario = async (run) => {
  const { failure } = run.parameters;
  if (failure === "success-status-with-error-body") {
    await armFault({ kind: "respond", status: 200, body: REFUSED_WITH_SUCCESS_STATUS, times: "until-cleared" });
  }
  const recorder = recordingFetch();
  const source = await openFailing(run, recorder);
  const query = failure === "wrong-field" ? { filter: filter.eq("no_such_field", 1) } : {};
  run.notes.push("The SDK writes no files, so only the read can leave rows behind");
  try {
    const { features } = await queryAll(source, query);
    run.observe({ typedError: false, serverMessageIncluded: false, rowCount: features.length, fileCount: 0 });
  } catch (error) {
    const explanation = await recorder.explanation();
    const text = error instanceof Error ? error.message : String(error);
    run.notes.push(`The server said "${explanation}" and the SDK said "${text}"`);
    run.observe({
      typedError: isHonuaError(error),
      serverMessageIncluded: explanation ? text.includes(explanation.replace(/\.$/, "")) : false,
      rowCount: 0,
      fileCount: 0,
    });
  }
};

const carriesCredential = ({ credentialIn }: LoggedRequest) => credentialIn.length > 0;

async function leadAway(run: ScenarioRun, client: HonuaClient, source: HonuaSource): Promise<void> {
  if (run.parameters.route === "opened-address") {
    const base = environment.secondOriginUrl;
    await (await openLayer({ transport: run.transport, layer: "points_50k", client, base })).query({ limit: 1 });
  } else if (run.parameters.route === "redirect") {
    await armFault({ kind: "redirect", times: "until-cleared" });
    await source.query({ limit: 1 });
  } else {
    await armFault({ kind: "next-link", times: "until-cleared" });
    const page = await source.query();
    if (!page.nextPage) throw new Error("The first page led nowhere");
    await page.nextPage();
  }
}

export const keepCredentials: Scenario = async (run) => {
  const client = run.connect();
  const source = await run.open("points_50k", client);
  await source.query({ limit: 1 });
  let failure: unknown;
  await leadAway(run, client, source).catch((error: unknown) => {
    failure = error;
    run.notes.push(describeError(error));
  });
  const away = await secondOriginRequests();
  run.observe({
    firstOriginCredentialCount: (await proxyRequests()).filter(carriesCredential).length,
    secondOriginRequestCount: away.length,
    refusedWithTypedError: isHonuaError(failure) && away.length === 0,
    credentialCount: away.filter(carriesCredential).length,
  });
};
