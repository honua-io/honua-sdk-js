/**
 * Shared types for `honua` CLI command handlers.
 *
 * @packageDocumentation
 */

import type { ParsedArgs } from "./args.js";

/** Connection context resolved once from global flags and passed to every command. */
export interface CommandContext {
  baseUrl?: string;
  apiKey?: string;
  bearerToken?: string;
  adminKey?: string;
  profile?: string;
}

export type CommandHandler = (parsed: ParsedArgs, ctx: CommandContext) => Promise<void>;

/**
 * A handler finished and printed its result, but the result is not success.
 * The CLI exits with {@link exitCode} instead of the generic failure code.
 */
export class CommandExitError extends Error {
  public readonly exitCode: number;

  public constructor(exitCode: number, message: string) {
    super(message);
    this.name = "CommandExitError";
    this.exitCode = exitCode;
  }
}
