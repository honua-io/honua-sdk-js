export const DEFAULT_CAPTURE_CACHE_CAPACITY = 256;

export class BoundedPropertyCache {
  private readonly cap: number;
  private readonly m = new Map<string, Readonly<Record<string, unknown>>>();

  constructor(capacity = DEFAULT_CAPTURE_CACHE_CAPACITY) {
    this.cap = Math.max(1, Math.floor(capacity));
  }

  get size(): number {
    return this.m.size;
  }

  get maxSize(): number {
    return this.cap;
  }

  capture(id: string, props: Record<string, unknown> | null | undefined): Readonly<Record<string, unknown>> {
    const copy: Record<string, unknown> = props ? { ...props } : {};
    if (this.m.has(id)) this.m.delete(id);
    else if (this.m.size >= this.cap) {
      const oldest = this.m.keys().next().value;
      if (oldest !== undefined) this.m.delete(oldest);
    }
    this.m.set(id, copy);
    return copy;
  }

  get(id: string): Readonly<Record<string, unknown>> | undefined {
    const val = this.m.get(id);
    if (!val) return undefined;
    this.m.delete(id);
    this.m.set(id, val);
    return val;
  }

  has(id: string): boolean {
    return this.m.has(id);
  }

  clear(): void {
    this.m.clear();
  }
}
