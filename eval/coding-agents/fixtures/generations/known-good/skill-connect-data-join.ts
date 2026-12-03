import { createHonua, queryFilter } from "@honua/sdk-js";
import type { SourceId } from "@honua/sdk-js/contract";
import { createExplorationContext } from "@honua/sdk-js/honua";

const baseUrl = process.env.HONUA_EVAL_BASE_URL;
if (!baseUrl) throw new Error("HONUA_EVAL_BASE_URL is required");

const honua = createHonua();
try {
  const layer = await honua.connect(`${baseUrl}/rest/services/EvalIncidents/FeatureServer/0`);
  const highRows = await layer.query({
    filter: queryFilter.eq("priority", "high"),
    fields: ["OBJECTID", "name", "priority"],
  });
  const exploration = createExplorationContext({
    datasetId: "incidents",
    sourceIds: ["incidents" as SourceId],
    preset: "globalLinked",
  });
  exploration.dispatch({
    kind: "select",
    viewId: "table",
    ids: highRows.features.map((row) => String(row.attributes.OBJECTID)),
    replace: true,
  });
  process.stdout.write(
    `${JSON.stringify({
      highCount: highRows.features.length,
      selectedCount: exploration.state.selection.length,
    })}\n`,
  );
} finally {
  await honua.dispose();
}
