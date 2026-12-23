interface Waiter<T> {
  readonly resolve: (result: IteratorResult<T, undefined>) => void;
  readonly reject: (error: Error) => void;
}

/** Events between a stream and the iterators that read it. */
export function createPendingEvents<T>() {
  const queue: T[] = [];
  const waiters: Waiter<T>[] = [];
  let ended = false;
  /** Why the events ended, until an iterator has reported it. */
  let failure: Error | undefined;

  function finish(): void {
    ended = true;
    for (const waiter of waiters.splice(0)) waiter.resolve({ value: undefined, done: true });
  }

  return {
    get ended() {
      return ended;
    },
    push(event: T): void {
      const waiter = waiters.shift();
      if (waiter) waiter.resolve({ value: event, done: false });
      else queue.push(event);
    },
    /** Queued events are still delivered, then the error once. */
    end(error?: Error): void {
      if (ended) return;
      const waiter = error && waiters.shift();
      if (waiter) waiter.reject(error);
      else failure = error;
      finish();
    },
    /** End without reporting a failure that no iterator has seen. */
    close(): void {
      failure = undefined;
      finish();
    },
    next(): Promise<IteratorResult<T, undefined>> {
      const event = queue.shift();
      if (event !== undefined) return Promise.resolve({ value: event, done: false });
      if (failure) {
        const error = failure;
        failure = undefined;
        return Promise.reject(error);
      }
      if (ended) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject });
      });
    },
  };
}
