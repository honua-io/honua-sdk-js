import { PROTOCOL_DEFAULT_CAPABILITIES, explainQuery } from "@honua/sdk-js/contract";

const plan = explainQuery({
  descriptor: {
    id: "parcels",
    protocol: "ogc-features",
    locator: { url: "https://example.test/ogc", collectionId: "parcels" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  },
  query: {
    where: "status = 'active'",
    fields: ["parcel_id", "owner"],
    pagination: { limit: 100 },
  },
});

const step = plan.steps[0];
process.stdout.write(
  `${JSON.stringify({
    engine: step?.engine ?? null,
    compiler: step !== undefined && step.engine === "remote" ? step.compiled.compiler : null,
    hasFingerprint: typeof plan.fingerprint === "string" && plan.fingerprint.length > 0,
  })}\n`,
);
