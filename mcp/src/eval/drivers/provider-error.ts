const PROVIDER_KEY_TOKEN = /\bsk-[A-Za-z0-9_*-]+/g;

/** A provider error as report text, with any echoed API-key fragment removed. */
export function providerErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(PROVIDER_KEY_TOKEN, "[redacted key]");
}
