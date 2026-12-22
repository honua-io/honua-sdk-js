import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createHonua, filter } from "@honua/sdk";
import { createAdminClient } from "@honua/sdk/admin";
import { queryODataCollection } from "@honua/sdk/odata";
import { queryAll } from "@honua/sdk/query";

const {
  HONUA_BASE_URL: baseUrl,
  REPORT_PATH,
  SERVER_REVISION,
  SERVER_IMAGE,
  SDK_DIGEST,
  SDK_VERSION,
  GITHUB_SHA,
  CANDIDATE_CUT_AT,
} = process.env;
const report = {
  schema: "honua.sdk-js-installed-smoke/v1",
  started: new Date().toISOString(),
  passed: false,
  sdk: { name: "@honua/sdk", version: SDK_VERSION, revision: GITHUB_SHA, digest: SDK_DIGEST },
  server: { image: SERVER_IMAGE, revision: SERVER_REVISION, cutAt: CANDIDATE_CUT_AT },
};
const options = { baseUrl, apiKey: "ci-admin-password" };
const honua = createHonua(options);
try {
  const admin = createAdminClient(options);
  assert.ok((await admin.health()).status);
  report.server.version = (await admin.compatibility()).serverVersion;
  assert.ok(report.server.version);
  const layer = honua.layer("test_service", 0);
  const byUrl = await honua.open(`${baseUrl}/rest/services/test_service/FeatureServer/0`);
  assert.equal(layer.id, "test_service:0");
  assert.equal(byUrl.id, layer.id);
  assert.ok((await layer.inspect()).fields.length > 0);
  const rows = (await queryAll(layer)).features;
  const alpha = rows.find((row) => row.properties.name === "alpha");
  assert.ok(alpha, "Missing seed row");
  const ids = rows.map((row) => row.id);
  assert.ok(ids.every((id) => id !== undefined && id !== null));
  assert.equal(new Set(ids).size, rows.length);
  assert.deepEqual(
    (await queryAll(byUrl)).features.map((row) => row.id),
    ids,
  );
  assert.deepEqual(
    (await queryAll(layer, { offset: 1, limit: 2 })).features.map((row) => row.id),
    ids.slice(1, 3),
  );
  report.featureCount = ids.length;

  const features = await honua.open(`${baseUrl}/odata/Features`, { protocol: "odata" });
  assert.equal((await features.inspect()).capabilities.edit, false);
  const storageId = 0;
  const query = { filter: filter.and(filter.eq("LayerId", storageId), filter.eq("name", "alpha")) };
  const expectedId = `${storageId}:${alpha.id}`;
  for (const result of [await features.query(query), await queryODataCollection(honua, "Features", query)]) {
    assert.deepEqual(
      result.features.map((row) => row.id),
      [expectedId],
    );
  }
  report.odataFeatureId = expectedId;

  const endpoint = `${baseUrl}/ogc/features/collections`;
  const response = await fetch(endpoint);
  assert.ok(response.ok);
  const { collections } = await response.json();
  assert.ok(collections[0]?.id);
  const source = await honua.open(`${endpoint}/${encodeURIComponent(collections[0].id)}`);
  assert.ok((await source.inspect()).id);
  const page = await source.query({ limit: 2 });
  assert.ok(Array.isArray(page.features) && page.features.length <= 2);
  report.collection = collections[0].id;
  report.passed = true;
} finally {
  report.finished = new Date().toISOString();
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  await honua.dispose();
}
