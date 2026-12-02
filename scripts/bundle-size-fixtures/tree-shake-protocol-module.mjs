/**
 * Tree-shaking regression fixture for functional protocol modules over
 * `HonuaProtocolTransport`.
 *
 * Proves that importing `{ createProtocolTransport, wms }` from `/honua`
 * excludes the monolithic `HonuaClient` facade and unrelated protocol families.
 */
import { createProtocolTransport, wms } from "../../dist/src/honua.js";

export { createProtocolTransport, wms };
