import { describe, expect, it } from "vitest";

import { createHonuaControlPlane } from "../src/control-plane/index.js";
import { HonuaClient } from "../src/index.js";

const rowError = {
  code: "import.geometry_missing",
  severity: "error",
  path: "/features/3",
  fieldId: "geometry",
  message: "Feature has no geometry.",
};
const warning = { code: "import.warning", severity: "warning", message: "2 records were skipped." };
const problem = {
  type: "https://honua.io/problems/admin",
  title: "Unprocessable Entity",
  status: 422,
  detail: "Every row failed validation.",
  code: "import.all_rows_failed",
  errors: [rowError, warning],
};

function answeringWithProblem() {
  return createHonuaControlPlane({
    client: new HonuaClient({
      baseUrl: "https://example.test",
      fetchFn: async () =>
        new Response(JSON.stringify(problem), {
          status: 422,
          headers: { "content-type": "application/problem+json" },
        }),
    }),
  });
}

describe("control-plane import problem responses", () => {
  it("rejects a refused import with the problem's code, per-row errors and warnings", async () => {
    const refused = answeringWithProblem().imports.create({
      sourceKind: "url",
      sourceUrl: "https://data.example.test/parcels.geojson",
    });

    await expect(refused).rejects.toMatchObject({
      name: "HonuaHttpError",
      statusCode: 422,
      message: "HTTP 422: Every row failed validation.",
      body: problem,
      receipt: { code: "import.all_rows_failed", fieldErrors: [rowError, warning] },
    });
  });
});
