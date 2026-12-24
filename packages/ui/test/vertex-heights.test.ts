import { describe, expect, it } from "vitest";
import { type EditableGeometry, VertexEditSession } from "../src/editor.js";

const HEIGHT_AND_MEASURE = [100, 7];
const pipe = (): EditableGeometry => ({
  type: "LineString",
  coordinates: [
    [0, 0, 100, 0],
    [4, 0, 120, 40],
  ],
});
const roof = (): EditableGeometry => ({
  type: "Polygon",
  coordinates: [
    [
      [0, 0, 10],
      [4, 0, 20],
      [4, 4, 30],
      [0, 0, 10],
    ],
  ],
});

describe("a vertex that moves keeps its height and measure", () => {
  it.each<[string, EditableGeometry, unknown]>([
    ["point", { type: "Point", coordinates: [0, 0, ...HEIGHT_AND_MEASURE] }, [1, 1, 100, 7]],
    [
      "line",
      pipe(),
      [
        [1, 1, 100, 0],
        [4, 0, 120, 40],
      ],
    ],
    [
      "polygon",
      roof(),
      [
        [
          [1, 1, 10],
          [4, 0, 20],
          [4, 4, 30],
          [1, 1, 10],
        ],
      ],
    ],
  ])("of a %s", (_type, geometry, coordinates) => {
    expect(new VertexEditSession(geometry).moveVertex(0, [1, 1]).coordinates).toEqual(coordinates);
  });

  it("when it snaps to a target", () => {
    const session = new VertexEditSession(pipe(), { snapTargets: [[1, 1]], snapToleranceDeg: 0.1 });
    expect(session.moveVertex(1, [1.01, 1]).coordinates[1]).toEqual([1, 1, 120, 40]);
  });

  it("unless the caller gives others", () => {
    expect(new VertexEditSession(pipe()).moveVertex(0, [1, 1, 55]).coordinates[0]).toEqual([1, 1, 55, 0]);
  });
});

describe("a new vertex gets values between those of its neighbours", () => {
  it.each([
    [0, [1, 0], [1, 0, 105, 10]],
    [-1, [-1, 0], [-1, 0, 100, 0]],
    [1, [5, 0], [5, 0, 120, 40]],
  ] as const)("after vertex %i of a line", (after, at, expected) => {
    const { coordinates } = new VertexEditSession(pipe()).insertVertex(after, [at[0], at[1]]);
    expect(coordinates[after + 1]).toEqual(expected);
  });

  it("before the first vertex of a polygon", () => {
    const [ring] = new VertexEditSession(roof()).insertVertex(-1, [2, 2]).coordinates as number[][][];
    expect(ring[0]).toEqual([2, 2, 20]);
    expect(ring[4]).toEqual(ring[0]);
  });

  it("on the closing side of a polygon", () => {
    const [ring] = new VertexEditSession(roof()).insertVertex(2, [2, 2]).coordinates as number[][][];
    expect(ring[3]).toEqual([2, 2, 20]);
    expect(ring[4]).toEqual(ring[0]);
  });
});

it("keeps a flat shape flat when the caller gives a height", () => {
  const session = new VertexEditSession({
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 1],
    ],
  });
  expect(session.moveVertex(0, [2, 2, 9]).coordinates).toEqual([
    [2, 2],
    [1, 1],
  ]);
});
