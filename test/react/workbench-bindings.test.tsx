// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  HONUA_WORKBENCH_ELEMENT_SOURCE_ID,
  type HonuaController,
  type HonuaWorkbench,
  createHonuaController,
  createHonuaWorkbench,
} from "../../src/app-controller/index.js";
import {
  useHonuaController,
  useHonuaControllerEvent,
  useHonuaWorkbench,
  useHonuaWorkbenchEvent,
  useHonuaWorkbenchState,
} from "../../src/react/index.js";
import { createRecordingAdapter } from "../helpers/workbench-adapter.js";

afterEach(cleanup);

interface Lifecycle {
  readonly controllers: HonuaController[];
  readonly workbenches: HonuaWorkbench[];
  readonly selections: number[];
  readonly toolChanges: Array<string | undefined>;
}

function Toolbar({ workbench }: { readonly workbench: HonuaWorkbench | undefined }) {
  const tools = useHonuaWorkbenchState(workbench, (current) => current.listTools()) ?? [];
  const activeToolId = useHonuaWorkbenchState(workbench, (current) => current.getActiveTool()?.id);
  return (
    <div role="toolbar" aria-label="Map tools">
      {tools.map((tool) => (
        <button
          key={tool.id}
          type="button"
          aria-pressed={tool.id === activeToolId}
          onClick={() => workbench?.activateTool(tool.id)}
        >
          {tool.label}
        </button>
      ))}
    </div>
  );
}

function Workbench({ lifecycle }: { readonly lifecycle: Lifecycle }) {
  const controller = useHonuaController(() => {
    const created = createHonuaController({
      adapter: createRecordingAdapter(),
      sourceIds: [HONUA_WORKBENCH_ELEMENT_SOURCE_ID],
    });
    lifecycle.controllers.push(created);
    return created;
  });
  const workbench = useHonuaWorkbench(controller, (live) => {
    const created = createHonuaWorkbench({
      controller: live,
      tools: [
        { id: "select", label: "Select", kind: "select" },
        { id: "point", label: "Draw point", kind: "draw-point" },
      ],
    });
    lifecycle.workbenches.push(created);
    return created;
  });
  useHonuaControllerEvent(controller, "selection-change", (event) => lifecycle.selections.push(event.selection.length));
  useHonuaWorkbenchEvent(workbench, "tool-change", (event) => lifecycle.toolChanges.push(event.activeToolId));
  const elementCount = useHonuaWorkbenchState(workbench, (current) => current.getElements().length) ?? 0;
  return (
    <section aria-label="Workbench">
      <Toolbar workbench={workbench} />
      <p data-testid="elements">{elementCount}</p>
    </section>
  );
}

function freshLifecycle(): Lifecycle {
  return { controllers: [], workbenches: [], selections: [], toolChanges: [] };
}

function isDisposed(controller: HonuaController): boolean {
  try {
    controller.getViewport();
    return false;
  } catch {
    return true;
  }
}

describe("controller and workbench hooks under StrictMode", () => {
  it("leave exactly one live controller and workbench after the double mount", () => {
    const lifecycle = freshLifecycle();
    render(
      <StrictMode>
        <Workbench lifecycle={lifecycle} />
      </StrictMode>,
    );
    const live = lifecycle.controllers.filter((controller) => !isDisposed(controller));
    expect(lifecycle.controllers.length).toBeGreaterThanOrEqual(2);
    expect(live).toHaveLength(1);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Select", "Draw point"]);
  });

  it("render workbench state and deliver each event once through the latest listener", async () => {
    const lifecycle = freshLifecycle();
    render(
      <StrictMode>
        <Workbench lifecycle={lifecycle} />
      </StrictMode>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Draw point" }));
    expect(screen.getByRole("button", { name: "Draw point" }).getAttribute("aria-pressed")).toBe("true");
    const workbench = lifecycle.workbenches.at(-1) as HonuaWorkbench;
    await act(async () => {
      const element = workbench.completeDrawing({ geometry: { type: "Point", coordinates: [0, 0] } });
      workbench.selectElement(element.id);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId("elements").textContent).toBe("1");
    expect(lifecycle.toolChanges).toEqual(["point"]);
    expect(lifecycle.selections).toEqual([1]);
  });
});

describe("controller and workbench hooks: teardown", () => {
  it("dispose everything on unmount", () => {
    const lifecycle = freshLifecycle();
    const view = render(
      <StrictMode>
        <Workbench lifecycle={lifecycle} />
      </StrictMode>,
    );
    view.unmount();
    expect(lifecycle.controllers.every(isDisposed)).toBe(true);
    expect(() => lifecycle.workbenches.at(-1)?.activateTool("point")).toThrow(/after dispose/);
  });

  it("re-create the workbench when the controller changes", () => {
    const lifecycle = freshLifecycle();
    function Switcher() {
      const [generation, setGeneration] = useState(0);
      const controller = useHonuaController(
        () => createHonuaController({ adapter: createRecordingAdapter() }),
        [generation],
      );
      const workbench = useHonuaWorkbench(controller, (live) => {
        const created = createHonuaWorkbench({ controller: live });
        lifecycle.workbenches.push(created);
        return created;
      });
      return (
        <button type="button" onClick={() => setGeneration((value) => value + 1)}>
          {workbench ? "ready" : "starting"}
        </button>
      );
    }
    render(<Switcher />);
    const before = lifecycle.workbenches.length;
    fireEvent.click(screen.getByRole("button"));
    expect(lifecycle.workbenches.length).toBe(before + 1);
    expect(() => lifecycle.workbenches[before - 1]?.activateTool("x")).toThrow(/after dispose/);
  });
});
