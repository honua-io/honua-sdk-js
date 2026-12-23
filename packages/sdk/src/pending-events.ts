import { HonuaError } from "./errors.js";

interface Waiter<T> {
  readonly resolve: (result: IteratorResult<T, undefined>) => void;
  readonly reject: (error: Error) => void;
}

const MAX_WAITING_EVENTS = 1_000;

/** Events between a stream and the iterators that read it. */
export class PendingEvents<T> {
  readonly #queue: T[] = [];
  readonly #waiters: Waiter<T>[] = [];
  #ended = false;
  /** Raised once, after the events that arrived before it. */
  #failure: Error | undefined;

  push(event: T): void {
    const waiter = this.#waiters.shift();
    if (waiter) waiter.resolve({ value: event, done: false });
    else if (this.#queue.length < MAX_WAITING_EVENTS && !this.#failure) this.#queue.push(event);
    else
      this.#failure ??= new HonuaError(
        `More than ${MAX_WAITING_EVENTS} events waited to be read. Open the stream again from the cursor of the last one read`,
        { code: "honua.stream.reader_behind" },
      );
  }

  /** Queued events are still delivered, then the error once. */
  end(error?: Error): void {
    if (this.#ended) return;
    const waiter = error && this.#waiters.shift();
    if (waiter) waiter.reject(error);
    else this.#failure ??= error;
    this.#finish();
  }

  /** End without reporting a failure that no iterator has seen. */
  close(): void {
    this.#failure = undefined;
    this.#finish();
  }

  next(): Promise<IteratorResult<T, undefined>> {
    const event = this.#queue.shift();
    if (event !== undefined) return Promise.resolve({ value: event, done: false });
    if (this.#failure) {
      const error = this.#failure;
      this.#failure = undefined;
      return Promise.reject(error);
    }
    if (this.#ended) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve, reject) => {
      this.#waiters.push({ resolve, reject });
    });
  }

  #finish(): void {
    this.#ended = true;
    for (const waiter of this.#waiters.splice(0)) waiter.resolve({ value: undefined, done: true });
  }
}
