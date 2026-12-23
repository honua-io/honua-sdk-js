export const SIGN_IN = {
  apiKey: "secret-key",
  token: () => "secret-token",
  headers: { "X-Tenant": "secret-tenant" },
  retries: 0,
} as const;

export const SOURCE_HEADERS = { "X-Source-Key": "secret-source" };

export const BEARER_ONLY = { token: SIGN_IN.token, retries: 0 } as const;

interface HeaderRecord {
  readonly headers: Readonly<Record<string, unknown>>;
}

export const carriesSecret = ({ headers }: HeaderRecord): boolean => JSON.stringify(headers).includes("secret-");

export const isSignedIn = ({ headers }: HeaderRecord): boolean =>
  headers["x-api-key"] === "secret-key" &&
  headers.authorization === "Bearer secret-token" &&
  headers["x-tenant"] === "secret-tenant";
