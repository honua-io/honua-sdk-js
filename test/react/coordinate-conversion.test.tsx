// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { HonuaCoordinateConversion, useCoordinateConversion } from "../../src/react/index.js";
import {
  type HonuaCoordinateChangeDetail,
  type HonuaCoordinateConversionElement,
  createHonuaCoordinateSystems,
  defineHonuaWebComponents,
} from "../../src/web-components/index.js";

beforeAll(() => defineHonuaWebComponents());
afterEach(() => cleanup());

function shadowPart<E extends Element>(element: Element, selector: string): E {
  const found = element.shadowRoot?.querySelector<E>(selector);
  if (!found) throw new Error(`missing ${selector}`);
  return found;
}

describe("useCoordinateConversion", () => {
  it("converts in render and reconverts only when the request changes by value", () => {
    const systems = createHonuaCoordinateSystems();
    const convert = vi.spyOn(systems, "convert");
    const { result, rerender } = renderHook(
      ({ y }) =>
        useCoordinateConversion(
          { sourceCrs: "CRS:84", targetCrs: "EPSG:4326", precision: 1, input: { x: 10, y } },
          systems,
        ),
      { initialProps: { y: 20 } },
    );
    expect(result.current).toMatchObject({ status: "converted", text: "20.0, 10.0" });
    rerender({ y: 20 });
    expect(convert).toHaveBeenCalledTimes(1);
    rerender({ y: 30 });
    expect(result.current).toMatchObject({ text: "30.0, 10.0" });
  });

  it("recomputes when switching between a position object and matching coordinate text", () => {
    const systems = createHonuaCoordinateSystems();
    const { result, rerender } = renderHook(
      ({ input }: { input: string | { x: number; y: number } }) =>
        useCoordinateConversion({ sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 0, input }, systems),
      { initialProps: { input: { x: 1, y: 2 } as string | { x: number; y: number } } },
    );
    expect(result.current).toMatchObject({ status: "converted", text: "1, 2" });
    rerender({ input: "1,2" });
    expect(result.current).toMatchObject({ status: "converted", text: "2, 1" });
    rerender({ input: { x: 1, y: 2 } });
    expect(result.current).toMatchObject({ status: "converted", text: "1, 2" });
  });

  it("returns the refusal instead of throwing", () => {
    const { result } = renderHook(() =>
      useCoordinateConversion({ targetCrs: "EPSG:4326", precision: 1, input: "0, 0" }),
    );
    expect(result.current).toMatchObject({ status: "refused", code: "crs-required" });
  });
});

it("renders the element with attributes and properties, and reports each conversion once under StrictMode", () => {
  const changes: HonuaCoordinateChangeDetail[] = [];
  const systems = createHonuaCoordinateSystems();
  const { container } = render(
    <StrictMode>
      <HonuaCoordinateConversion
        sourceCrs="EPSG:4326"
        targetCrs="EPSG:3857"
        precision={2}
        mapId="map"
        label="Coordinates"
        systems={systems}
        messages={{ convert: "Umrechnen" }}
        onChange={(detail) => changes.push(detail)}
      />
    </StrictMode>,
  );
  const element = container.querySelector("honua-coordinate-conversion") as HonuaCoordinateConversionElement;
  expect(element.getAttribute("precision")).toBe("2");
  expect(element.getAttribute("for")).toBe("map");
  expect(element.systems).toBe(systems);
  expect(shadowPart(element, "[data-convert]").textContent).toBe("Umrechnen");
  act(() => {
    element.convertText("21.3069, -157.8583");
  });
  expect(changes).toHaveLength(1);
  expect(changes[0]?.result).toMatchObject({ status: "converted", text: "-17572705.57, 2428510.98" });
});

it("stops reporting after unmount", () => {
  const onChange = vi.fn();
  const { container, unmount } = render(
    <HonuaCoordinateConversion sourceCrs="CRS:84" targetCrs="EPSG:4326" precision={1} onChange={onChange} />,
  );
  const element = container.querySelector("honua-coordinate-conversion") as HonuaCoordinateConversionElement;
  unmount();
  element.convertText("0, 0");
  expect(onChange).not.toHaveBeenCalled();
});
