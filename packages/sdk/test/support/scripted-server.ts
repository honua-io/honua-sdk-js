import { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** `hang` never answers, `reset` drops the connection, and the `half` variants do so after half a body. */
export type Step =
  | "hang"
  | "reset"
  | "half-hang"
  | "half-reset"
  | { readonly status?: number; readonly headers?: Readonly<Record<string, string>>; readonly body?: unknown };

export interface ScriptedServer {
  readonly origin: string;
  readonly requests: { readonly method: string; readonly url: string; readonly headers: IncomingHttpHeaders }[];
  close(): Promise<void>;
}

function perform(step: Step, response: ServerResponse): void {
  if (step === "hang") return;
  if (step === "reset") {
    response.destroy();
    return;
  }
  if (step === "half-hang" || step === "half-reset") {
    response.writeHead(200, { "Content-Type": "application/json", "Content-Length": "100" });
    response.write('{"half":', () => step === "half-reset" && response.destroy());
    return;
  }
  const { status = 200, headers, body = {} } = step;
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function drain(request: IncomingMessage): Promise<void> {
  for await (const _chunk of request);
}

/** Answer each request with the next step; a request after the last step gets status 418. */
export async function startScriptedServer(steps: readonly Step[]): Promise<ScriptedServer> {
  const requests: ScriptedServer["requests"] = [];
  const server = createServer(async (request, response) => {
    await drain(request);
    const step = steps[requests.length] ?? { status: 418, body: { message: "Unexpected request" } };
    requests.push({ method: request.method ?? "", url: request.url ?? "", headers: request.headers });
    perform(step, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
