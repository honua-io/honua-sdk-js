import { writeFileSync } from "node:fs";
import { environment, readSuiteFile, resetData } from "../environment.js";
import { clearFaults, clearLogs } from "../fault-proxy.js";
import { buildDashboard, driveMap, saveOnce } from "./browser.js";
import { explainFailures, keepCredentials } from "./failures.js";
import { followChanges } from "./live-updates.js";
import { shareClient } from "./load.js";
import { mountWithFilter } from "./mounted-map.js";
import { resolveConflict, roundTrip } from "./offline.js";
import {
  combineConditions,
  countAndAggregate,
  keepFilters,
  readBigNumbers,
  readCoordinateSystem,
  readShapes,
  readWindows,
  sendLargeFilters,
} from "./queries.js";
import {
  changePageSize,
  discoverLayers,
  passHundredPages,
  readEverything,
  readPastSilentCap,
  readUnderPrefix,
} from "./reads.js";
import { type Parameters, type Scenario, type ScenarioCase, ScenarioRun, describeError } from "./scenario-run.js";
import { isolateBadEdit, loseReply, readReceipts, retryInOrder, transferAttachments } from "./writes.js";

const SDK = "js";
const TIERS = ["pr", "nightly", "candidate"];
const READ_PATH_PARAMETERS = ["readPath", "path", "source"];

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  R01: readEverything,
  R02: changePageSize,
  R03: passHundredPages,
  R04: countAndAggregate,
  R05: readWindows,
  R06: readBigNumbers,
  R07: readShapes,
  R08: readCoordinateSystem,
  R09: keepFilters,
  R10: sendLargeFilters,
  R11: explainFailures,
  R12: discoverLayers,
  R13: keepCredentials,
  R14: readUnderPrefix,
  R15: combineConditions,
  R16: shareClient,
  R18: readPastSilentCap,
  W01: readReceipts,
  W02: loseReply,
  W03: retryInOrder,
  W04: isolateBadEdit,
  W05: roundTrip,
  W08: resolveConflict,
  W09: transferAttachments,
  W10: followChanges,
  U01: buildDashboard,
  U02: driveMap,
  U03: saveOnce,
  U04: mountWithFilter,
};
/** These only read and set no faults, so they may share the server. Paging in fives takes minutes. */
const ONLY_READS = new Set(["R01", "R02", "R04", "R06", "R07", "R08", "R10", "R12", "R15"]);
const CONCURRENT_READS = 4;
const CHANGES_DATA = new Set(["R05", "R09", "W01", "W02", "W03", "W04", "W05", "W08", "W09", "W10", "U03"]);

interface ListedScenario {
  readonly id: string;
  readonly tier: string;
  readonly tierOverrides?: readonly { readonly when: Parameters; readonly tier: string }[];
  readonly appliesTo: { readonly sdks: readonly string[]; readonly transports: readonly string[] };
  /** Combinations that cannot occur. */
  readonly exceptions?: readonly { readonly when: Parameters }[];
  readonly parameters?: Readonly<Record<string, readonly (string | number)[]>>;
}

const combinations = (parameters: ListedScenario["parameters"] = {}): Parameters[] =>
  Object.entries(parameters).reduce<Parameters[]>(
    (all, [name, values]) => all.flatMap((chosen) => values.map((value) => ({ ...chosen, [name]: value }))),
    [{}],
  );

const matches =
  (values: Parameters) =>
  ({ when }: { readonly when: Parameters }): boolean =>
    Object.entries(when).every(([name, value]) => values[name] === value);

const canOccur = ({ exceptions = [] }: ListedScenario, values: Parameters): boolean =>
  !exceptions.some(matches(values));

function runsAtTier({ tier, tierOverrides = [] }: ListedScenario, values: Parameters): boolean {
  const override = tierOverrides.find(matches(values));
  return TIERS.indexOf(override?.tier ?? tier) <= TIERS.indexOf(environment.tier);
}

if (!TIERS.includes(environment.tier)) throw new Error(`Unknown tier "${environment.tier}"`);

/** Every combination that the suite lists for this SDK. */
function listCases(): ScenarioCase[] {
  const readPaths: Record<string, readonly string[]> = readSuiteFile("sdks.v1.json").sdks[SDK].readPaths;
  const listed: ListedScenario[] = readSuiteFile("scenarios.v1.json").scenarios;
  return listed
    .filter(({ appliesTo }) => appliesTo.sdks.includes(SDK))
    .flatMap((scenario) =>
      scenario.appliesTo.transports
        .filter((transport) => transport in readPaths)
        .flatMap((transport) =>
          combinations(scenario.parameters)
            .filter((parameters) => {
              const values = { ...parameters, transport };
              return canOccur(scenario, values) && runsAtTier(scenario, values);
            })
            .filter((parameters) =>
              READ_PATH_PARAMETERS.every(
                (name) => !(name in parameters) || readPaths[transport].includes(String(parameters[name])),
              ),
            )
            .map((parameters) => ({ scenario: scenario.id, transport, parameters })),
        ),
    );
}

async function prepareServer(scenario: string): Promise<void> {
  if (ONLY_READS.has(scenario)) return;
  await clearFaults();
  if (CHANGES_DATA.has(scenario)) resetData();
  await clearLogs();
}

async function play(run: ScenarioRun): Promise<void> {
  const { scenario } = run.scenarioCase;
  try {
    await prepareServer(scenario);
    await SCENARIOS[scenario](run);
  } catch (error) {
    run.problems.push(describeError(error));
  } finally {
    await run.dispose();
  }
}

async function runCase(scenarioCase: ScenarioCase) {
  const { scenario, transport, parameters } = scenarioCase;
  const start = performance.now();
  const run = new ScenarioRun(scenarioCase);
  const isWritten = scenario in SCENARIOS;
  if (isWritten) await play(run);
  else run.problems.push("This runner has no code for the scenario");
  const message = [...run.problems, ...run.notes].join(" | ");
  const result = {
    scenario,
    transport,
    ...(Object.keys(parameters).length ? { parameters } : {}),
    status: isWritten ? (run.problems.length ? "failed" : "passed") : "skipped",
    observations: run.observations,
    durationSeconds: Math.round(performance.now() - start) / 1000,
    ...(message ? { message } : {}),
  };
  const values = Object.entries(parameters).map(([name, value]) => ` ${name}=${value}`);
  console.log(`${scenario} ${transport}${values.join("")}: ${result.status} in ${result.durationSeconds} s ${message}`);
  return result;
}

type Result = Awaited<ReturnType<typeof runCase>>;

async function runCases(cases: readonly ScenarioCase[], concurrency: number): Promise<Result[]> {
  const results: Result[] = [];
  const waiting = [...cases.entries()];
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) results[next[0]] = await runCase(next[1]);
  };
  await Promise.all(Array.from({ length: concurrency }, work));
  return results;
}

const [resultsPath, only] = process.argv.slice(2);
if (!resultsPath) throw new Error("Usage: run <results.json> [scenario,...]");
const selected = only?.split(",");
const cases = listCases().filter(({ scenario }) => !selected || selected.includes(scenario));
const isRead = ({ scenario }: ScenarioCase) => ONLY_READS.has(scenario);
const results = [
  ...(await runCases(cases.filter(isRead), CONCURRENT_READS)),
  ...(await runCases(
    cases.filter((scenarioCase) => !isRead(scenarioCase)),
    1,
  )),
];
const suiteVersion = readSuiteFile("scenarios.v1.json").version;
/** Set when the packages came from the registry. */
const packageVersion = process.env.SDK_CONFORMANCE_PACKAGE_VERSION;
writeFileSync(resultsPath, JSON.stringify({ sdk: SDK, suiteVersion, packageVersion, results }, null, 2));
