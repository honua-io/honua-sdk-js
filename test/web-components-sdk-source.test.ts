import { describe, expect, it } from "vitest";

import { createHonuaApplicationContext } from "../src/web-components/application-context.js";
import type { ProtocolNeutralSource } from "../src/web-components/index.js";

function sdkSourceStub(): ProtocolNeutralSource {
  return {
    descriptor: { id: "parcels" },
    protocol: () => undefined,
    adapter: () => undefined,
  } as unknown as ProtocolNeutralSource;
}

describe("protocol-neutral app-platform source binding", () => {
  it("accepts an SDK source directly in an app-platform binding without a cast", () => {
    const sdkSource = sdkSourceStub();
    const context = createHonuaApplicationContext({ binding: { source: sdkSource } });

    expect(context.snapshot.binding.source).toBe(sdkSource);
    expect(context.snapshot.binding.source?.descriptor.id).toBe("parcels");
  });
});
