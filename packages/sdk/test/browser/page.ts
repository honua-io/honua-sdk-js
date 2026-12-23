import { createHonua } from "@honua/sdk";
import { type RequestKindName, sendRequestKind } from "../support/request-kinds.js";
import { BEARER_ONLY, SIGN_IN, SOURCE_HEADERS } from "../support/sign-in.js";

const CREDENTIALS = { all: SIGN_IN, bearer: BEARER_ONLY, source: { retries: 0 } } as const;

export interface PageRequest {
  readonly name: RequestKindName;
  readonly root: string;
  readonly baseUrl?: string;
  readonly credentials: keyof typeof CREDENTIALS;
}

/** Resolves to the error message, or `null` when the request succeeded. */
async function send({ name, root, baseUrl, credentials }: PageRequest): Promise<string | null> {
  try {
    await sendRequestKind(name, {
      root,
      options: { ...CREDENTIALS[credentials], baseUrl },
      headers: credentials === "source" ? SOURCE_HEADERS : undefined,
    });
    return null;
  } catch (error) {
    return String(error);
  }
}

/** Read a stream over two connections. Resolves to the cursors of its events, or to the error message. */
async function readTwice({ root, credentials }: Omit<PageRequest, "name">): Promise<unknown[] | string> {
  await using client = createHonua({ ...CREDENTIALS[credentials], baseUrl: root });
  const url = `${root}/events`;
  const stream = await client.stream(url, { url, transport: "sse", reconnect: true, maxReconnectAttempts: 0 });
  const events = stream[Symbol.asyncIterator]();
  try {
    return [(await events.next()).value.cursor, (await events.next()).value.cursor];
  } catch (error) {
    return String(error);
  } finally {
    stream.close();
  }
}

Object.assign(globalThis, { send, readTwice });
