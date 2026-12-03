/**
 * Internal lazy-load boundary for kernel query planning and execution.
 *
 * Kept dynamically imported by `src/kernel/index.ts` so root `createHonua()`
 * bundles code-split the query planner/executor without overlapping the
 * static re-exports from `src/index.ts` or `src/map/*`.
 *
 * @module
 */

export { executeQueryPlan } from "../query-planner/executor.js";
export { explainQuery, parseQueryPlan, serializeQueryPlan } from "../query-planner/planner.js";
