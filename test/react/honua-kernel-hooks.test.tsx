// @vitest-environment jsdom
import { act, render, waitFor } from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_DEFAULT_CAPABILITIES, createDataset } from "../../src/contract/index.js";
import { HonuaClient } from "../../src/core/client.js";
import { type HonuaKernel, createHonuaKernel } from "../../src/kernel/index.js";
import {
  HonuaProvider,
  useHonuaClient,
  useHonuaConnection,
  useHonuaKernel,
  useHonuaSource,
} from "../../src/react/index.js";

function makeFakeDiscoveredConnection(disposeSpy: ReturnType<typeof vi.fn>) {
  const descriptor = {
    id: "parcels",
    protocol: "ogc-features" as const,
    locator: { url: "https://gis.example/ogc/features", collectionId: "parcels" },
    capabilities: PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"],
  };
  const dataset = createDataset({
    id: "ds",
    client: new HonuaClient({ baseUrl: "https://gis.example" }),
    skipCompatibilityCheck: true,
    sources: [descriptor],
  });
  return {
    dataset,
    inspection: {
      endpoint: "https://gis.example/ogc/features",
      protocol: "ogc-features",
      defaultSourceId: "parcels",
      sources: [{ descriptor, capabilities: descriptor.capabilities, discovery: "declared", provenance: [], capabilityDecisions: [] }],
      diagnostics: [],
      cacheStatus: "miss",
      cacheIdentity: { endpoint: "https://gis.example/ogc/features", protocol: "ogc-features", authorizationScopeFingerprint: "public" },
    },
    source: (id?: string) => dataset.source(id ?? "parcels")!,
    dispose: disposeSpy,
  };
}

function makeKernelFixture() {
  const disposeSpy = vi.fn(async () => {});
  const discovered = makeFakeDiscoveredConnection(disposeSpy);
  const kernel = createHonuaKernel({ connectDelegate: async () => discovered as never });
  return { kernel, disposeSpy };
}

describe("<HonuaProvider honua={...}> and kernel hooks", () => {
  it("provides HonuaKernel, connects via useHonuaConnection, and resolves Source via useHonuaSource", async () => {
    const { kernel, disposeSpy } = makeKernelFixture();
    let seenSourceId: string | undefined;
    let seenProtocol: string | undefined;
    let seenKernel: unknown;

    function Probe() {
      seenKernel = useHonuaKernel();
      const conn = useHonuaConnection("https://gis.example/ogc/features");
      const src = useHonuaSource("https://gis.example/ogc/features");
      seenProtocol = conn.inspection?.protocol;
      seenSourceId = src.source?.descriptor.id;
      return <div data-testid="probe">{src.loading ? "loading" : (src.sourceId ?? "none")}</div>;
    }

    const view = render(
      <HonuaProvider honua={kernel}>
        <Probe />
      </HonuaProvider>,
    );
    await waitFor(() => expect(view.getByTestId("probe").textContent).toBe("parcels"));
    expect(seenKernel).toBe(kernel);
    expect(seenProtocol).toBe("ogc-features");
    expect(seenSourceId).toBe("parcels");
    await act(async () => view.unmount());
    await kernel.dispose();
    expect(disposeSpy).toHaveBeenCalled();
  });

  it("survives React <StrictMode> mount -> unmount -> remount with symmetric effect kernel lifecycle", async () => {
    const kernels: HonuaKernel[] = [];
    function StrictProbe() {
      const src = useHonuaSource("https://gis.example/ogc/features");
      return <div data-testid="strict-probe">{src.loading ? "loading" : (src.sourceId ?? "none")}</div>;
    }
    function StrictHost() {
      const [honua, setHonua] = useState<HonuaKernel | null>(null);
      useEffect(() => {
        const { kernel } = makeKernelFixture();
        kernels.push(kernel);
        setHonua(kernel);
        return () => {
          setHonua(null);
          void kernel.dispose();
        };
      }, []);
      return honua ? <HonuaProvider honua={honua}><StrictProbe /></HonuaProvider> : null;
    }

    const view = render(<StrictMode><StrictHost /></StrictMode>);
    await waitFor(() => expect(view.getByTestId("strict-probe").textContent).toBe("parcels"));
    expect(kernels.length).toBeGreaterThanOrEqual(2);
    await act(async () => view.unmount());
  });

  it("throws a clear guidance error when useHonuaClient is called under a kernel-only HonuaProvider", () => {
    const { kernel } = makeKernelFixture();
    function BadProbe() {
      useHonuaClient();
      return null;
    }
    expect(() =>
      render(<HonuaProvider honua={kernel}><BadProbe /></HonuaProvider>),
    ).toThrow(/useHonuaClient requires <HonuaProvider client=/);
  });
});
