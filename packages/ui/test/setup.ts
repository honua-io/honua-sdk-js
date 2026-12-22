// React uses this flag to verify that rendering and updates run inside act().
if (typeof document !== "undefined") {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
}
