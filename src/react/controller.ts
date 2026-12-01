/**
 * React bindings for `HonuaController` and `HonuaWorkbench`.
 *
 * Each hook that creates a controller or workbench creates it inside an
 * effect and disposes it in the effect's cleanup, so React StrictMode's
 * mount, unmount, mount sequence leaves exactly one live instance and the
 * first one fully released. The hooks return `undefined` until that effect
 * has run.
 *
 * @experimental
 * @module
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Structural lifecycle contract for controllers and workbenches owned by React hooks. */
export interface DisposableResource {
  dispose(): void;
}

/** Structural typed event-emitter contract satisfied by `HonuaController` and `HonuaWorkbench`. */
export interface HonuaEventEmitterLike<
  TEvent extends { readonly type: string } = { readonly type: string },
  TType extends TEvent["type"] = TEvent["type"],
> {
  readonly __honuaEvents?: TEvent;
  on(type: TType, listener: (event: Extract<TEvent, { readonly type: TType }>) => void): () => void;
}

/** Structural revision-tracked store contract satisfied by `HonuaWorkbench`. */
export interface HonuaRevisionStoreLike {
  readonly revision: number;
  subscribe(listener: () => void): () => void;
}

/** Creates a resource after mount, disposes it on unmount, and re-creates it when `deps` change. */
function useOwnedResource<T extends DisposableResource>(create: () => T, deps: readonly unknown[]): T | undefined {
  const [resource, setResource] = useState<T | undefined>(undefined);
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    const created = createRef.current();
    setResource(created);
    return () => {
      created.dispose();
      setResource((current) => (current === created ? undefined : current));
    };
  }, deps);
  return resource;
}

/** A controller owned by the component: created after mount, disposed on unmount. */
export function useHonuaController<TController extends DisposableResource>(
  create: () => TController,
  deps: readonly unknown[] = [],
): TController | undefined {
  return useOwnedResource(create, deps);
}

/**
 * A workbench over `controller`, re-created when the controller changes and
 * disposed with the component. While a new controller's workbench is being
 * created the hook returns `undefined`, never the previous controller's.
 */
export function useHonuaWorkbench<TController, TWorkbench extends DisposableResource>(
  controller: TController | undefined,
  create: (controller: TController) => TWorkbench,
): TWorkbench | undefined {
  const [binding, setBinding] = useState<{ controller: TController; workbench: TWorkbench } | undefined>();
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    if (!controller) return undefined;
    const created = { controller, workbench: createRef.current(controller) };
    setBinding(created);
    return () => {
      created.workbench.dispose();
      setBinding((current) => (current === created ? undefined : current));
    };
  }, [controller]);
  return binding && binding.controller === controller ? binding.workbench : undefined;
}

/** Listens to one controller event for as long as the component is mounted; the latest listener always runs. */
export function useHonuaControllerEvent<TEvent extends { readonly type: string }, TType extends TEvent["type"]>(
  controller: HonuaEventEmitterLike<TEvent, NoInfer<TType>> | undefined,
  type: TType,
  listener: (event: Extract<TEvent, { readonly type: TType }>) => void,
): void {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;
  useEffect(() => controller?.on(type, (event) => listenerRef.current(event)), [controller, type]);
}

/** Listens to one workbench event for as long as the component is mounted; the latest listener always runs. */
export function useHonuaWorkbenchEvent<TEvent extends { readonly type: string }, TType extends TEvent["type"]>(
  workbench: HonuaEventEmitterLike<TEvent, NoInfer<TType>> | undefined,
  type: TType,
  listener: (event: Extract<TEvent, { readonly type: TType }>) => void,
): void {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;
  useEffect(() => workbench?.on(type, (event) => listenerRef.current(event)), [workbench, type]);
}

const NO_SUBSCRIPTION = (): (() => void) => () => undefined;

/**
 * A value read from the workbench. The snapshot is keyed by the workbench's
 * own `revision` and by `select`, so a change made before this component
 * subscribed, or a new selector, is never served from a stale cache.
 */
export function useHonuaWorkbenchState<TWorkbench extends HonuaRevisionStoreLike, T>(
  workbench: TWorkbench | undefined,
  select: (workbench: TWorkbench) => T,
): T | undefined {
  const cache = useRef<SelectionCache<TWorkbench, T> | undefined>(undefined);
  const subscribe = useCallback(
    (notify: () => void): (() => void) => (workbench ? workbench.subscribe(notify) : NO_SUBSCRIPTION()),
    [workbench],
  );
  const read = (): T | undefined => {
    if (!workbench) return undefined;
    const current = cache.current;
    if (current?.workbench === workbench && current.revision === workbench.revision && current.select === select) {
      return current.value;
    }
    const value = select(workbench);
    cache.current = { workbench, revision: workbench.revision, select, value };
    return value;
  };
  return useSyncExternalStore(subscribe, read, read);
}

interface SelectionCache<TWorkbench, T> {
  readonly workbench: TWorkbench;
  readonly revision: number;
  readonly select: (workbench: TWorkbench) => T;
  readonly value: T;
}
