import type {
  EditItemResult,
  EditResult,
  FeatureEdits,
  FeatureUpdate,
  HonuaClient,
  HonuaSource,
  OfflineDataOptions,
  SourceProtocol,
} from "@honua/sdk/offline";
import type {
  FilterExpr,
  HonuaQuery,
  QueryFeature,
  SampleOptions,
  SourceCapabilities,
  SourceField,
  SourceMetadata,
} from "@honua/sdk/query";
import { expectTypeOf, it } from "vitest";

interface ParcelRow extends Record<string, unknown> {
  readonly zone: string;
  readonly area: number;
}

it("exports signature types from subpaths and accepts an interface row type", () => {
  expectTypeOf<QueryFeature<ParcelRow>["properties"]>().toEqualTypeOf<ParcelRow>();
  expectTypeOf<FeatureUpdate<ParcelRow>["properties"]>().toEqualTypeOf<Partial<ParcelRow> | undefined>();
  expectTypeOf<FeatureEdits<ParcelRow>["updates"]>().toEqualTypeOf<readonly FeatureUpdate<ParcelRow>[] | undefined>();
  expectTypeOf<HonuaQuery>().toBeObject();
  expectTypeOf<SampleOptions>().toBeObject();
  expectTypeOf<OfflineDataOptions>().toBeObject();
  expectTypeOf<SourceProtocol>().toBeString();
  expectTypeOf<SourceCapabilities>().toBeObject();
  expectTypeOf<SourceField>().toBeObject();
  expectTypeOf<SourceMetadata>().toBeObject();
  expectTypeOf<FilterExpr>().toBeObject();
  expectTypeOf<EditItemResult>().toBeObject();
  expectTypeOf<EditResult>().toBeObject();
  expectTypeOf<HonuaClient>().toBeObject();
  expectTypeOf<HonuaSource<ParcelRow>>().toBeObject();
});
