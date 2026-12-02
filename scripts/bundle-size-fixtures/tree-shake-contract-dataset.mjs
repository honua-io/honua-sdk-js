/**
 * Tree-shaking regression fixture for `/contract` consumers importing only
 * `{ createDataset }` from the consolidated contract barrel.
 *
 * Ensures heavy validators (PROJJSON v0.7), optional gRPC runtime adapters,
 * and renderer peers remain excluded from minimal contract builds.
 */
import { createDataset } from "../../dist/src/contract/index.js";

export { createDataset };
