import { createHonua, filter } from "@honua/sdk";
import { registerHonuaSource } from "@honua/ui";
import { registerHonuaEditor } from "@honua/ui/editor";
import "maplibre-gl/dist/maplibre-gl.css";

const imports = { createHonua, filter, registerHonuaSource };

declare global {
  /** What an application imports, for the scripts that a test runs in the page. */
  var honua: typeof imports;
}

registerHonuaEditor();
globalThis.honua = imports;
