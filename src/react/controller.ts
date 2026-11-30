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

import type {
  HonuaController,
  HonuaControllerEventFor,
  HonuaControllerEventType,
  HonuaWorkbench,
  HonuaWorkbenchEventFor,
  HonuaWorkbenchEventType,
} from "../app-controller/index.js";

interface Disposable {
  dispose(): void;
}

/** Creates a resource after mount, disposes it on unmount, and re-creates it when `deps` change. */
function useOwnedResource<T extends Disposable>(create: () => T, deps: readonly unknown[]): T | undefined {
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
export function useHonuaController(
  create: () => HonuaController,
  deps: readonly unknown[] = [],
): HonuaController | undefined {
  return useOwnedResource(create, deps);
}

/** A workbench over `controller`, re-created when the controller changes and disposed with the component. */
export function useHonuaWorkbench(
  controller: HonuaController | undefined,
  create: (controller: HonuaController) => HonuaWorkbench,
): HonuaWorkbench | undefined {
  const [workbench, setWorkbench] = useState<HonuaWorkbench | undefined>(undefined);
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    if (!controller) return undefined;
    const created = createRef.current(controller);
    setWorkbench(created);
    return () => {
      created.dispose();
      setWorkbench((current) => (current === created ? undefined : current));
    };
  }, [controller]);
  return workbench;
}

/** Listens to one controller event for as long as the component is mounted; the latest listener always runs. */
export function useHonuaControllerEvent<TType extends HonuaControllerEventType>(
  controller: HonuaController | undefined,
  type: TType,
  listener: (event: HonuaControllerEventFor<TType>) => void,
): void {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;
  useEffect(() => controller?.on(type, (event) => listenerRef.current(event)), [controller, type]);
}

/** Listens to one workbench event for as long as the component is mounted; the latest listener always runs. */
export function useHonuaWorkbenchEvent<TType extends HonuaWorkbenchEventType>(
  workbench: HonuaWorkbench | undefined,
  type: TType,
  listener: (event: HonuaWorkbenchEventFor<TType>) => void,
): void {
  const listenerRef = useRef(listener);
  listenerRef.current = listener;
  useEffect(() => workbench?.on(type, (event) => listenerRef.current(event)), [workbench, type]);
}

const NO_SUBSCRIPTION = (): (() => void) => () => undefined;

/**
 * A value read from the workbench, re-read after every workbench change.
 * `select` runs only when the workbench changed, so it may build new arrays.
 */
export function useHonuaWorkbenchState<T>(
  workbench: HonuaWorkbench | undefined,
  select: (workbench: HonuaWorkbench) => T,
): T | undefined {
  const cache = useRef<{ workbench: HonuaWorkbench | undefined; version: number; value: T | undefined }>({
    workbench: undefined,
    version: -1,
    value: undefined,
  });
  const version = useRef(0);
  const selectRef = useRef(select);
  selectRef.current = select;
  const subscribe = useCallback(
    (notify: () => void): (() => void) =>
      workbench
        ? workbench.subscribe(() => {
            version.current += 1;
            notify();
          })
        : NO_SUBSCRIPTION(),
    [workbench],
  );
  const read = (): T | undefined => {
    const current = cache.current;
    if (current.workbench === workbench && current.version === version.current) return current.value;
    const value = workbench ? selectRef.current(workbench) : undefined;
    cache.current = { workbench, version: version.current, value };
    return value;
  };
  return useSyncExternalStore(subscribe, read, read);
}
