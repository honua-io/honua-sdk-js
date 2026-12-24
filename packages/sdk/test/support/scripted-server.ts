import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type RecordedRequest, type Step, UNEXPECTED_REQUEST } from "./scripted-steps.js";

export interface ScriptedServer {
  readonly origin: string;
  readonly requests: RecordedRequest[];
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
  const { status = 200, headers, body = {} } = step as Exclude<Step, string>;
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(typeof body === "string" ? body : JSON.stringify(body));
}

async function drain(request: IncomingMessage): Promise<void> {
  for await (const _chunk of request);
}

/** Answer each request with the next step; a request after the last step gets status 418. */
export async function startScriptedServer(steps: readonly Step[]): Promise<ScriptedServer> {
  const requests: RecordedRequest[] = [];
  const server = createServer(async (request, response) => {
    await drain(request);
    const step = steps[requests.length] ?? UNEXPECTED_REQUEST;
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
