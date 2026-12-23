interface Waiter<T> {
  readonly resolve: (result: IteratorResult<T, undefined>) => void;
  readonly reject: (error: Error) => void;
}

/** Events between a stream and the iterators that read it. */
export class PendingEvents<T> {
  readonly #queue: T[] = [];
  readonly #waiters: Waiter<T>[] = [];
  #ended = false;
  /** Why the events ended, until an iterator has reported it. */
  #failure: Error | undefined;

  get ended(): boolean {
    return this.#ended;
  }

  push(event: T): void {
    const waiter = this.#waiters.shift();
    if (waiter) waiter.resolve({ value: event, done: false });
    else this.#queue.push(event);
  }

  /** Queued events are still delivered, then the error once. */
  end(error?: Error): void {
    if (this.#ended) return;
    const waiter = error && this.#waiters.shift();
    if (waiter) waiter.reject(error);
    else this.#failure = error;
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
