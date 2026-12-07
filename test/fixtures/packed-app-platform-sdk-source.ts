// Packed consumer: sources created with installed @honua/sdk-js and @honua/sdk
// tarballs, handed directly to installed @honua/app-platform components.
import {
  createFeatureEditorWorkflow,
  createHonuaApplicationContext,
  createHonuaFeatureInspection,
  createHonuaFeatureRecords,
  createHonuaFeatureTable,
} from "@honua/app-platform/web-components";
import { connect as connectSplitSdk } from "@honua/sdk/honua";
import { connect } from "@honua/sdk-js/honua";

export async function bindSdkSource(endpoint: string): Promise<void> {
  const connection = await connect({
    authorizationScopeFingerprint: "packed-consumer-scope",
    endpoint,
    protocol: "geoservices-feature-service",
  });
  const sdkSource = connection.source();

  createHonuaApplicationContext({ status: "ready", binding: { source: sdkSource, sourceIdentity: sdkSource.descriptor.id } });
  createHonuaFeatureTable({ source: sdkSource, sourceId: sdkSource.descriptor.id });
  createFeatureEditorWorkflow({ source: sdkSource });
  createHonuaFeatureRecords({ source: sdkSource });
  createHonuaFeatureInspection({ resolveSource: () => sdkSource });

  const splitConnection = await connectSplitSdk({
    authorizationScopeFingerprint: "packed-consumer-scope",
    endpoint,
    protocol: "geoservices-feature-service",
  });
  const splitSource = splitConnection.source();
  createHonuaApplicationContext({ status: "ready", binding: { source: splitSource, sourceIdentity: splitSource.descriptor.id } });

  // @ts-expect-error members other than protocol()/adapter() are still checked
  createHonuaApplicationContext({ status: "ready", binding: { source: { ...sdkSource, descriptor: 1 } } });
}
