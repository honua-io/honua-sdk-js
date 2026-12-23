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

Object.assign(globalThis, { send });
