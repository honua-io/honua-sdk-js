/** `hang` never answers, `reset` drops the connection, and the `half` variants do so after half a body. */
export type Step =
  | "hang"
  | "reset"
  | "half-hang"
  | "half-reset"
  | { readonly status?: number; readonly headers?: Readonly<Record<string, string>>; readonly body?: unknown };

export interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/** The answer to a request after the last step. */
export const UNEXPECTED_REQUEST: Step = { status: 418, body: { message: "Unexpected request" } };

export const OK: Step = { body: { answer: 42 } };
export const BUSY: Step = { status: 503, body: { message: "Busy" } };

/** What became of a call, without waiting for it. */
export function track<T>(work: Promise<T>) {
  const call: { value?: T; error?: any; settled: boolean } = { settled: false };
  work.then(
    (value) => Object.assign(call, { value, settled: true }),
    (error) => Object.assign(call, { error, settled: true }),
  );
  return call;
}
