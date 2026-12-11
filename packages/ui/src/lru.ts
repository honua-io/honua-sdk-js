export const DEFAULT_CAPTURE_CACHE_CAPACITY = 256;

/**
 * Bounded LRU cache used to capture feature properties on hover/selection
 * without unbounded memory growth during pointer movement.
 */
export class BoundedPropertyCache {
  private readonly capacity: number;
  private readonly store = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(capacity = DEFAULT_CAPTURE_CACHE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
  }

  get size(): number {
    return this.store.size;
  }

  get maxSize(): number {
    return this.capacity;
  }

  capture(
    featureId: string,
    properties: Record<string, unknown> | null | undefined,
  ): Readonly<Record<string, unknown>> {
    const cloned: Record<string, unknown> = properties ? { ...properties } : {};
    if (this.store.has(featureId)) {
      this.store.delete(featureId);
    } else if (this.store.size >= this.capacity) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(featureId, cloned);
    return cloned;
  }

  get(featureId: string): Readonly<Record<string, unknown>> | undefined {
    const existing = this.store.get(featureId);
    if (!existing) return undefined;
    // Promote on access for true LRU semantics
    this.store.delete(featureId);
    this.store.set(featureId, existing);
    return existing;
  }

  has(featureId: string): boolean {
    return this.store.has(featureId);
  }

  clear(): void {
    this.store.clear();
  }
}
