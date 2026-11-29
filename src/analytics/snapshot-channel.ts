/**
 * The current snapshot of a watch and the listeners that follow it. Like DOM event listeners, a
 * throwing listener is reported and never stops the others or the watch. A listener that publishes
 * a newer snapshot (for example by disposing the watch) ends this delivery, so no listener sees an
 * older state after a newer one.
 */
export class SnapshotChannel<S> {
  readonly #listeners = new Set<(snapshot: S) => void>();
  #current: S;

  public constructor(initial: S) {
    this.#current = initial;
  }

  public get current(): S {
    return this.#current;
  }

  /** Called once immediately with the current snapshot. Returns an unsubscribe. */
  public subscribe(listener: (snapshot: S) => void): () => void {
    listener(this.#current);
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  public publish(next: S): void {
    this.#current = next;
    for (const listener of [...this.#listeners]) {
      if (this.#current !== next) return;
      try {
        listener(next);
      } catch (error) {
        reportListenerError(error);
      }
    }
  }

  public clear(): void {
    this.#listeners.clear();
  }
}

function reportListenerError(error: unknown): void {
  const report = (globalThis as { reportError?: (error: unknown) => void }).reportError;
  if (report) report(error);
  else
    queueMicrotask(() => {
      throw error;
    });
}
