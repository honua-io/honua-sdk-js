import { expect, it } from "vitest";
import { VertexEditSession } from "../src/editor-vertex.js";

const SQUARE = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
  [0, 0],
];
const OUTER = [
  [20, 20],
  [30, 20],
  [30, 30],
  [20, 30],
  [20, 20],
];
const HOLE = [
  [22, 22],
  [28, 22],
  [28, 28],
  [22, 28],
  [22, 22],
];

it("edits one vertex of a MultiPolygon hole without modifying other parts or rings", () => {
  const session = new VertexEditSession({ type: "MultiPolygon", coordinates: [[SQUARE], [OUTER, HOLE]] });
  const moved = session.moveVertex(0, [23, 23], { partIndex: 1, ringIndex: 1 });
  expect(moved.type).toBe("MultiPolygon");
  if (moved.type === "MultiPolygon") {
    expect(moved.coordinates[0]).toEqual([SQUARE]);
    expect(moved.coordinates[1][0]).toEqual(OUTER);
    expect(moved.coordinates[1][1][0]).toEqual([23, 23]);
    expect(moved.coordinates[1][1][4]).toEqual([23, 23]);
  }
  expect(session.undo()).toEqual({ type: "MultiPolygon", coordinates: [[SQUARE], [OUTER, HOLE]] });
});

it("edits MultiPoint vertices with move, insert, and delete", () => {
  const start: [number, number][] = [
    [0, 0],
    [5, 5],
  ];
  const session = new VertexEditSession({ type: "MultiPoint", coordinates: start });
  expect(session.moveVertex(1, [6, 7])).toEqual({
    type: "MultiPoint",
    coordinates: [
      [0, 0],
      [6, 7],
    ],
  });
  expect(session.insertVertex(1, [9, 9])).toEqual({
    type: "MultiPoint",
    coordinates: [
      [0, 0],
      [6, 7],
      [9, 9],
    ],
  });
  expect(session.deleteVertex(0)).toEqual({
    type: "MultiPoint",
    coordinates: [
      [6, 7],
      [9, 9],
    ],
  });
});

it("edits one MultiLineString part independently with undo", () => {
  const a: [number, number][] = [
    [0, 0],
    [1, 1],
  ];
  const b: [number, number][] = [
    [10, 10],
    [20, 20],
  ];
  const session = new VertexEditSession({ type: "MultiLineString", coordinates: [a, b] });
  expect(session.moveVertex(1, [25, 25], { partIndex: 1 })).toEqual({
    type: "MultiLineString",
    coordinates: [
      a,
      [
        [10, 10],
        [25, 25],
      ],
    ],
  });
  expect(session.undo()).toEqual({ type: "MultiLineString", coordinates: [a, b] });
});
