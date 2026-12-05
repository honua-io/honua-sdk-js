/**
 * `honua` CLI entry point: a first-class command-line wrapper around
 * `@honua/sdk-js`. Parses global connection flags, dispatches to a subcommand,
 * and maps SDK errors to clean, non-stacktrace exit codes.
 *
 * Reusing the SDK means every verb inherits the same auth, retry, PBF decoding,
 * and error handling as the library — the CLI never speaks raw HTTP.
 *
 * @packageDocumentation
 */

import { HonuaCommandError } from "../control-plane/index.js";
import { ArgError, getBoolean, getString, parseArgs } from "./args.js";
import type { FlagSpec, ParsedArgs } from "./args.js";
import { type CommandContext, CommandExitError, type CommandHandler } from "./command.js";
import { adminCommand } from "./commands/admin.js";
import { layersCommand, servicesCommand } from "./commands/catalog.js";
import { connectionCommand, importCommand } from "./commands/control-plane.js";
import { doctorCommand } from "./commands/doctor.js";
import { explainCommand } from "./commands/explain.js";
import { exportCommand } from "./commands/export.js";
import { geocodeCommand } from "./commands/geocode.js";
import { NATIVE_GP_VERBS, gpProcessCommand } from "./commands/gp-processes.js";
import { gpCommand } from "./commands/gp.js";
import { loginCommand, logoutCommand, whoamiCommand } from "./commands/login.js";
import { mapCommand, tilesCommand } from "./commands/map.js";
import { queryCommand } from "./commands/query.js";
import { sceneCommand } from "./commands/scene.js";
import { stacCommand } from "./commands/stac.js";
import { studioCommand } from "./commands/studio.js";
import { versionCommand } from "./commands/version.js";
import { printLine } from "./output.js";

export const CLI_VERSION = "0.8.0"; // x-release-please-version

const GLOBAL_FLAGS: FlagSpec[] = [
  { name: "base-url" },
  { name: "api-key" },
  { name: "admin-key" },
  { name: "profile" },
  { name: "body" },
  { name: "content-type" },
  { name: "path", multiple: true },
  { name: "query", multiple: true },
  { name: "header", multiple: true },
  { name: "secret-output" },
  { name: "directory" },
  { name: "http-port" },
  { name: "native-server-image" },
  { name: "native-console-image" },
  { name: "native-release-id" },
  { name: "native-gateway-command" },
  { name: "native-gateway-arg", multiple: true },
  { name: "native-gateway-url" },
  { name: "native-gateway-key-env" },
  { name: "native-gp-workspace-url" },
  { name: "native-gp-workspace-key-env" },
  { name: "native-console-port" },
  { name: "native-model-kind" },
  { name: "native-model-endpoint" },
  { name: "native-model-name" },
  { name: "native-model-region" },
  { name: "native-model-key-env" },
  { name: "locator" },
  { name: "provider" },
  { name: "user-agent" },
  { name: "protocol" },
  { name: "id" },
  { name: "capabilities" },
  { name: "collection" },
  { name: "type-name" },
  { name: "entity-set" },
  { name: "geometry-column" },
  { name: "resolver" },
  { name: "resource-id" },
  { name: "resource-version" },
  { name: "authorization-context" },
  { name: "where" },
  { name: "bbox" },
  { name: "datetime" },
  { name: "collections", multiple: true },
  { name: "fields", multiple: true },
  { name: "format" },
  { name: "size" },
  { name: "output", alias: "o" },
  { name: "limit" },
  { name: "exchange" },
  { name: "replay" },
  { name: "classification" },
  { name: "redaction-acknowledged" },
  { name: "share-with-support" },
  { name: "granted-by" },
  { name: "bundle-id" },
  { name: "preview-bytes" },
  { name: "timeout-ms" },
  { name: "manifest" },
  { name: "manifest-sha256" },
  { name: "catalog-receipt" },
  { name: "service-id" },
  { name: "layer-id" },
  { name: "inputs" },
  { name: "input", multiple: true },
  { name: "mode" },
  { name: "style-evidence" },
  { name: "style-png" },
  { name: "package" },
  { name: "intent" },
  { name: "message" },
  { name: "generation" },
  { name: "source-kind" },
  { name: "source-url" },
  { name: "connection" },
  { name: "title" },
  { name: "description" },
  { name: "scene-id" },
  { name: "longitude" },
  { name: "latitude" },
  { name: "upload-id" },
  { name: "resume" },
  { name: "chunk-bytes" },
  { name: "options" },
  { name: "workspace" },
  { name: "actor" },
  { name: "tenant" },
  { name: "if-match" },
  { name: "idempotency-key" },
  { name: "kind" },
  { name: "bucket" },
  { name: "prefix" },
  { name: "region" },
  { name: "endpoint" },
  { name: "public", boolean: true },
  { name: "count", boolean: true },
  { name: "image", boolean: true },
  { name: "wait", boolean: true },
  { name: "async", boolean: true },
  { name: "requires-auth", boolean: true },
  { name: "json", boolean: true },
  { name: "dry-run", boolean: true },
  { name: "yes", boolean: true },
  { name: "help", alias: "h", boolean: true },
  { name: "version", alias: "V", boolean: true },
];

const COMMANDS: Record<string, CommandHandler> = {
  admin: adminCommand,
  connection: connectionCommand,
  import: importCommand,
  services: servicesCommand,
  layers: layersCommand,
  query: queryCommand,
  scene: sceneCommand,
  gp: gpProcessCommand,
  explain: explainCommand,
  export: exportCommand,
  stac: stacCommand,
  studio: studioCommand,
  geocode: geocodeCommand,
  map: mapCommand,
  tiles: tilesCommand,
  login: loginCommand,
  logout: logoutCommand,
  whoami: whoamiCommand,
  doctor: doctorCommand,
};

const HELP = `honua — command-line client for Honua geospatial servers (wraps @honua/sdk-js)

USAGE
  honua <command> [options]

CATALOG
  honua services                              List published services
  honua layers <service>                      List layers/tables in a service

LOCAL GP DEVELOPMENT
  honua gp <command> [options]                Delegate to the installed honua-gp-devkit
      No server URL required. Install the devkit separately or set HONUA_GP_CLI.

SERVER GEOPROCESSING (OGC API - Processes)
  honua gp execute <processId> [--inputs <json|@file>] [--input <name>=<value> ...]
      [--mode async|sync] [--wait] [--timeout-ms <ms>] [--json]
  honua gp job status|results|cancel <jobId> [--timeout-ms <ms>] [--yes] [--json]
      Inputs are checked against the process description before submission. Exit codes:
      0 success or accepted, 1 failed or dismissed, 2 usage, 124 deadline, 130 interrupted.

DATA
  honua query <service>/<layer> [options]     Query features (the workhorse verb)
      --where <sql>        SQL filter (default 1=1)
      --bbox minx,miny,maxx,maxy   Spatial intersect filter (WGS84)
      --fields <name>      Output field (repeatable; default *)
      --count              Return a feature count only
      --limit N            Max features (default 25)
      --format table|geojson|json  Output shape (default table)

  honua explain <ref> [options]               Compile a query into a deterministic execution plan (no server call)
      --protocol <id>      Source protocol (default geoservices-feature-service)
      --where / --bbox / --fields / --limit    Query shape to plan
      --collection / --type-name / --entity-set   Protocol locator for OGC/WFS/OData
      --resource-id / --resolver / --authorization-context   Opaque GeoParquet identity
      --resource-version   Stable GeoParquet data revision (never a credential)
      --json               Emit the full plan (stages, pushdown, compiled request, fingerprint)

STAC
  honua stac collections                      List STAC collections
  honua stac search [options]                 Search STAC items
      --bbox / --datetime / --collections / --limit

GEOCODING
  honua geocode "<address>" [--locator <name>] [--limit N]
      --provider honua|nominatim|photon|pelias   Geocoding provider (default honua)
      --base-url <url>     Provider endpoint (required for third-party providers; no default endpoint is baked in)
      --user-agent <ua>    User-Agent for Nominatim public-instance policy compliance

CONTROL-PLANE COMMANDS (shared command layer; every transport uses these)
  honua connection test <connectionId> [options]
      Probe a stored connection through the shared connection.test command.
      --workspace <id>           Owning workspace, when the deployment scopes them

  honua connection add --kind object-storage [options]
      Print the object-storage quick-create link and probe the connection when --id is supplied.
      --bucket / --prefix / --region / --endpoint   Non-secret quick-create hints
      --id <connectionId>        Test the configured connection after printing the link

  honua export <serviceId/layerId> [--id <exportId>] [--public --yes] [--timeout-ms <ms>]
      Create a cloud-native Export (PMTiles + GeoParquet + Portolan STAC collection).
      --public waits for a server-confirmed public URL (requires --yes); --timeout-ms bounds the wait (default 600000).
  honua export list              List Exports
  honua export remove <exportId> Unpublish an Export (requires --yes)

  honua import create --source-kind <kind> [options]
      Enqueue an import job through the shared import.create command.
      --source-kind <kind>       Import source kind, e.g. geojson or postgis (required)
      --source-url <url>         Source URL, when the import reads a location
      --connection <id>          Stored connection, when the import reads a system
      --workspace <id>           Workspace that will own the imported content
      --title <text>             Human title for the resulting content
      --options <json|@file>     Import-kind-specific options, passed through verbatim

  honua studio draft save-version <draftId> [--generation <nonnegative integer>]
      Save an immutable version through the shared studio.draft.saveVersion command.
      --generation <n>          Check draft generation before and after saving

  These accept the shared command flags below, as honua map publish does:
      --if-match / --idempotency-key / --actor / --tenant / --dry-run / --yes / --json

MAPS
  honua map export <service>[/<layers>] --bbox ... --size WxH [-o out.png]
  honua tiles <service> <z>/<x>/<y> [-o tile.png]
      Cached map tile from the service's MapServer
      --image              Read the ImageServer tile cache instead (--format png|jpg|tif)

  honua map publish [<mapId>] --package <json|@file> [options]
      Publish a map document through the shared control-plane command layer.
      --package <json|@file>     honua_map_package.v1 document (required)
      --intent <json|@file>      Requested publication route and visibility; server approval still required
      --workspace <id>           Owning workspace
      --message <text>           Publication message recorded with the version
      --if-match <etag>          Optimistic-concurrency validator
      --idempotency-key <key>    Explicit key (derived from the input otherwise)
      --actor <id> --tenant <id> Acting identity echoed onto the receipt
      --dry-run                  Print the plan; never contacts the server
      --yes                      Required to actually publish
      --json                     Emit the full command receipt

SCENES (3D Tiles, models, point clouds)
  honua scene list [--json]
  honua scene get <sceneId> [--json]
  honua scene resolve <sceneId> [--json]
  honua scene import <file> --format <3d-tiles|gltf|glb|obj> [--longitude <degrees> --latitude <degrees>] [--scene-id <id>] [--async [--wait]] [--yes]
  honua scene status <jobId> [--wait] [--timeout-ms <ms>] [--json]
  honua scene retire <datasetId> [--yes] [--json]

AUTH / CONFIG
  honua login --base-url <url> [--api-key <key>]
  honua logout
  honua whoami

SUPPORT DIAGNOSTICS
  honua doctor --exchange <capture.json> --classification <value>
      --redaction-acknowledged=true|false --share-with-support=true|false
      --output <bundle.json> [--base-url <public-server>]
  honua doctor --replay <bundle.json> --base-url <server> --output <result.json>
      Emits local schema-validated sanitized evidence. Never uploads. Replay permits only bounded GET/HEAD.

ADMIN CONTROL PLANE
  honua admin <group> <operationId> [options]  Typed admin operation (connect/import/publish/
                                               configure/secure/release/operate)
  honua admin api <operationId> [options]      Complete 456-operation escape hatch
  honua admin operations [group]               List generated operation inventory
  honua admin qualify --manifest <file> --manifest-sha256 <digest> --catalog-receipt <file>
      Qualify local setup, the bounded workflow view, and style/render.
      Add --service-id --layer-id <service layer index> --bbox minx,miny,maxx,maxy --yes to apply
      a discovered preset.
      Or replay --style-evidence <file> --style-png <file>. --output writes the redacted receipt.

GLOBAL OPTIONS
  --base-url <url>     Server base URL (or env HONUA_BASE_URL)
  --api-key <key>      API key (or env HONUA_API_KEY)
  --admin-key <key>    Admin key (or env HONUA_ADMIN_KEY; admin commands only)
  --profile <name>     Named connection profile from the Honua config file
  HONUA_BEARER_TOKEN   Ephemeral bearer credential; replaces saved API/Admin keys
  --json               Machine-readable JSON output
  -h, --help           Show help
  -V, --version        Show the CLI version and, when a server is configured, its
                       Honua platform version (--json adds platformVersion)

EXAMPLES
  HONUA_BASE_URL=https://demo.honua.io honua services
  honua query maui-parcels/1 --count
  honua query maui-parcels/1 --where "zone = '1'" --limit 5
  honua stac collections
`;

/**
 * Run the CLI with a raw argv (everything after `node honua`). Returns an exit
 * code; never calls `process.exit` so it stays testable.
 */
export async function run(argv: ReadonlyArray<string>, ctxOverride: Partial<CommandContext> = {}): Promise<number> {
  const command = argv[0];

  // Except for the server verbs `execute` and `job`, which the devkit does not
  // define, the engine owns its arguments, including repeated parameters and
  // --help. Do not parse those as server flags or fall back to a remote submission.
  if (command === "gp" && !NATIVE_GP_VERBS.has(argv[1] ?? "")) {
    return gpCommand(argv.slice(1));
  }

  // Top-level help / version (also when no command given).
  if (!command || command === "help" || command === "--help" || command === "-h") {
    printLine(HELP);
    return 0;
  }
  const isVersion = command === "--version" || command === "-V" || command === "version";
  const handler: CommandHandler | undefined = isVersion
    ? (parsed, ctx) => versionCommand(parsed, ctx, CLI_VERSION)
    : COMMANDS[command];
  if (!handler) {
    printLine(`Unknown command: ${command}\n`, process.stderr);
    printLine(HELP);
    return 2;
  }

  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv.slice(1), GLOBAL_FLAGS);
  } catch (err) {
    if (err instanceof ArgError) {
      printLine(`error: ${err.message}`, process.stderr);
      return 2;
    }
    throw err;
  }

  if (parsed.flags.help === true) {
    printLine(HELP);
    return 0;
  }

  const ctx: CommandContext = {
    baseUrl: ctxOverride.baseUrl ?? getString(parsed, "base-url"),
    apiKey: ctxOverride.apiKey ?? getString(parsed, "api-key"),
    bearerToken: ctxOverride.bearerToken,
    adminKey: ctxOverride.adminKey ?? getString(parsed, "admin-key"),
    profile: ctxOverride.profile ?? getString(parsed, "profile"),
  };

  try {
    await handler(parsed, ctx);
    return 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof HonuaCommandError && getBoolean(parsed, "json")) {
      // Keep the correlation id in the terminal's failure record. A message-only
      // error cannot be joined to the server audit row the command just created.
      printLine(JSON.stringify({ ...err.toJSON(), message }), process.stderr);
    } else if (getBoolean(parsed, "json")) {
      printLine(JSON.stringify({ error: message }), process.stderr);
    } else {
      printLine(`error: ${message}`, process.stderr);
    }
    if (err instanceof CommandExitError) return err.exitCode;
    if (err instanceof ArgError) return 2;
    if (err instanceof HonuaCommandError && (err.kind === "validation" || err.kind === "authorization")) return 2;
    return 1;
  }
}

export {
  MIGRATION_EVIDENCE_STATES,
  MIGRATION_MANIFEST_ARTIFACT_KIND,
  MIGRATION_MANIFEST_ARTIFACT_VERSION,
  MIGRATION_PARITY_EVIDENCE_ARTIFACT_KIND,
  MIGRATION_PARITY_EVIDENCE_ARTIFACT_VERSION,
  MIGRATION_SOURCE_INVENTORY_ARTIFACT_KIND,
  MIGRATION_SOURCE_INVENTORY_ARTIFACT_VERSION,
} from "../core/types.js";
export type {
  MigrationCompatibilityAssessment,
  MigrationCutoverReadinessItem,
  MigrationCutoverReadinessSummary,
  MigrationEvidenceState,
  MigrationExternalDependency,
  MigrationInventoryAuthPosture,
  MigrationInventoryCodedValue,
  MigrationInventoryCompleteness,
  MigrationInventoryContainer,
  MigrationInventoryField,
  MigrationInventoryResource,
  MigrationInventoryScanRequest,
  MigrationInventorySourceKind,
  MigrationInventoryStyle,
  MigrationInventorySummary,
  MigrationManifestArtifact,
  MigrationManifestReviewItem,
  MigrationManifestStyleAction,
  MigrationManifestSummary,
  MigrationManifestTargetResource,
  MigrationParityEvidenceArtifact,
  MigrationParityEvidenceItem,
  MigrationParityEvidenceSection,
  MigrationReadinessAttestation,
  MigrationReadinessAttestationItem,
  MigrationSourceIdentity,
  MigrationSourceInventoryArtifact,
  MigrationSpatialReferenceInfo,
} from "../core/types.js";
export * from "../local-install.js";
