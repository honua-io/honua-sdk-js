import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";

export interface FileRequest {
  readonly method: string;
  readonly name: string;
  readonly range?: string;
}

export interface FileServer {
  readonly origin: string;
  readonly requests: FileRequest[];
  close(): Promise<void>;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
};

function readRange(header: string | undefined, size: number): readonly [number, number] | undefined {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (!first && !last) return undefined;
  if (!first) return [Math.max(0, size - Number(last)), size - 1];
  return [Number(first), last ? Math.min(Number(last), size - 1) : size - 1];
}

/** Serve files the way object storage does: whole, or the one range that a request names. */
export async function startFileServer(directories: Readonly<Record<string, string>>): Promise<FileServer> {
  const requests: FileRequest[] = [];
  const server = createServer(async (request, response) => {
    const [, root, ...segments] = new URL(request.url ?? "/", "http://localhost").pathname.split("/");
    const name = segments.join("/");
    const { method = "GET", headers } = request;
    const bytes = await readFile(join(directories[root] ?? "/missing", name)).catch(() => null);
    if (!bytes) return response.writeHead(404).end();
    requests.push({ method, name, range: headers.range });
    const range = readRange(headers.range, bytes.byteLength);
    const body = range ? bytes.subarray(range[0], range[1] + 1) : bytes;
    response.writeHead(range ? 206 : 200, {
      "Accept-Ranges": "bytes",
      "Content-Type": CONTENT_TYPES[extname(name)] ?? "application/octet-stream",
      "Content-Length": body.byteLength,
      ...(range ? { "Content-Range": `bytes ${range[0]}-${range[1]}/${bytes.byteLength}` } : {}),
    });
    response.end(method === "HEAD" ? undefined : body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
