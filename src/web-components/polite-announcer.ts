/**
 * A polite live region that speaks a changing figure at most once per
 * interval: the latest text wins, and a burst of updates (playback ticks,
 * a statistic re-querying on every filter change) is announced once it has
 * had a moment to settle rather than on every tick.
 *
 * @module
 */

/** Shortest gap between two announcements from one region. */
export const POLITE_ANNOUNCEMENT_INTERVAL_MS = 2000;

export class PoliteAnnouncer {
  #region: Element | undefined;
  #announced = "";
  #pending: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #lastAt = Number.NEGATIVE_INFINITY;

  /** The live region the announcements are written to. */
  public attach(region: Element | null | undefined): void {
    this.#region = region ?? undefined;
  }

  public announce(text: string): void {
    if (text === this.#announced && this.#timer === undefined) return;
    const wait = this.#lastAt + POLITE_ANNOUNCEMENT_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      this.#write(text);
      return;
    }
    this.#pending = text;
    this.#timer ??= setTimeout(() => {
      this.#timer = undefined;
      if (this.#pending !== undefined) this.#write(this.#pending);
    }, wait);
  }

  /** Drop any announcement still waiting; the region keeps its last text. */
  public cancel(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#pending = undefined;
  }

  #write(text: string): void {
    this.#pending = undefined;
    this.#announced = text;
    this.#lastAt = Date.now();
    if (this.#region) this.#region.textContent = text;
  }
}
