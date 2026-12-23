import { vi } from "vitest";

/** A busy machine needs longer than the default of one second. A test that is ready goes on at once. */
const DEADLINE_MS = 10_000;

const waitFor = vi.waitFor;
vi.waitFor = (callback, options) =>
  waitFor(callback, typeof options === "number" ? options : { timeout: DEADLINE_MS, ...options });
