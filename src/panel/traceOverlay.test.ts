import { describe, expect, it } from "vitest";

import { initialTopology } from "../core/scene.js";
import type { TraceFrame } from "../core/trace.js";
import { parseDrawing, type Drawing } from "./drawing.js";
import { edgePath, shownEdges, traceOverlay, type SceneVisibility } from "./traceOverlay.js";

type Op = Record<string, unknown>;

function node(gvid: number, name: string, shape: Op[]): Record<string, unknown> {
  return { _gvid: gvid, name, _draw_: [{ op: "C", color: "#ffffff" }, ...shape], _ldraw_: [{ op: "F", size: 16, face: "x" }, { op: "T", pt: [0, 0], align: "c", text: name }] };
}

function edge(gvid: number, tail: number, head: number, id: string, points: number[][], extra: Op = {}): Record<string, unknown> {
  return { _gvid: gvid, tail, head, id, _draw_: [{ op: "b", points }], _hdraw_: [{ op: "P", points: [[0, 0], [1, 1], [2, 0]] }], ...extra };
}

function drawing(edges: Array<Record<string, unknown>> = []): Drawing {
  const objects = [
    node(0, "a0", [{ op: "E", rect: [20, 30, 10, 12] }]),
    node(1, "a1", [{ op: "P", points: [[40, 10], [60, 10], [60, 30], [40, 30]] }]),
  ];
  return parseDrawing(JSON.stringify({ bb: "0,0,100,100", objects, edges }), { kind: "binary-tree", directed: true, nodes: [], edges: [], ranks: [] });
}

function frame(patch: Partial<TraceFrame>): TraceFrame {
  return { topology: initialTopology([]), labels: {}, pointers: {}, visited: [], frontier: [], dimmed: [], notes: {}, ...patch };
}

function overlay(scene: Drawing, patch: Partial<TraceFrame>, visibility: SceneVisibility | null = null) {
  return traceOverlay(scene, frame(patch), shownEdges(scene, visibility), visibility);
}

const at = (badge: { x: number; y: number; anchor: string }): [number, number, string] => [badge.x, badge.y, badge.anchor];

describe("traceOverlay", () => {
  it("collects node and cell states in a stable order", () => {
    const { states } = overlay(drawing(), { current: "a1", frontier: ["a0"], dimmed: ["a0"], visited: ["a0", "a1", "b0.1"] });
    expect(states.get("a0")).toBe("visited frontier dimmed");
    expect(states.get("a1")).toBe("visited current");
    expect(states.get("b0.1")).toBe("visited");
  });

  it("puts pointer badges above nodes and clips long name lists into a tooltip", () => {
    const { badges } = overlay(drawing(), { pointers: { prev: "a0", curr: "a1", a: "a1", b: "a1", c: "a1" } });
    expect(badges.map((badge) => [badge.className, badge.text, badge.x, badge.y, badge.title])).toEqual([
      ["graphy-pointer", "prev", 20, -48, null],
      ["graphy-pointer", "curr, a, b, …", 50, -36, "curr, a, b, c"],
    ]);
  });

  it("ellipsizes long pointer names", () => {
    const [badge] = overlay(drawing(), { pointers: { an_extremely_long_slow_pointer: "a0", fast: "a0" } }).badges;
    expect(badge?.text).toBe("an_extremel…, fast");
    expect(badge?.title).toBe("an_extremely_long_slow_pointer, fast");
  });

  it("outlines cells held by named pointers instead of drawing badges", () => {
    const result = overlay(drawing(), { current: "b0.2", pointers: { "r,c": "b0.1", "nr,nc": "b0.2" } });
    expect(result.states.get("b0.1")).toBe("pointer");
    expect(result.states.get("b0.2")).toBe("current pointer");
    expect(result.badges).toHaveLength(0);
  });

  it("moves badges and values off the edges that meet a node", () => {
    const scene = drawing([
      edge(0, 1, 0, "s:a1>a0", [[20, 80], [20, 60], [20, 50], [20, 42]]),
      edge(1, 0, 1, "s:a0>a1", [[20, 30], [40, 30], [50, 30], [50, 30]]),
    ]);
    const { badges } = overlay(scene, { pointers: { node: "a0" }, note: "dist", notes: { dist: { a0: "7" } } });
    expect(badges.map(at)).toEqual([[4, -26, "end"], [31.31, -42.73, "start"]]);
  });

  it("only counts edges shown in the frame when placing badges", () => {
    const scene = drawing([edge(0, 1, 0, "s:a1>a0", [[20, 80], [20, 60], [20, 50], [20, 42]])]);
    const visibility: SceneVisibility = { dynamic: new Set(["a0", "a1"]), view: { nodes: new Set(["a0", "a1"]), edges: new Map() } };
    expect(overlay(scene, { pointers: { node: "a0" } }, visibility).badges.map(at)).toEqual([[20, -48, "middle"]]);
    expect(overlay(scene, { pointers: { node: "a0" } }).badges.map(at)).not.toEqual([[20, -48, "middle"]]);
  });

  it("skips badges on nodes hidden in the frame", () => {
    const visibility: SceneVisibility = { dynamic: new Set(["a0", "a1"]), view: { nodes: new Set(["a1"]), edges: new Map() } };
    expect(overlay(drawing(), { pointers: { p: "a0", q: "a1" } }, visibility).badges.map((badge) => badge.text)).toEqual(["q"]);
  });

  it("writes only the active per-node value beside each node", () => {
    const { badges } = overlay(drawing(), { note: "dist", notes: { dist: { a0: "3" }, indeg: { a1: "1" } } });
    expect(badges.map((badge) => [badge.className, badge.text, badge.x, badge.y])).toEqual([["graphy-note", "3", 36, -26]]);
  });

  it("highlights only the shown edge the trace is walking, in either direction", () => {
    const scene = drawing([edge(0, 0, 1, "s:a0>a1", [[20, 30], [40, 30], [50, 30], [50, 30]])]);
    expect([...overlay(scene, { edge: ["a1", "a0"] }).active]).toEqual(["s:a0>a1"]);
    expect([...overlay(scene, {}).active]).toEqual([]);
    const hidden: SceneVisibility = { dynamic: new Set(["a0", "a1"]), view: { nodes: new Set(["a0", "a1"]), edges: new Map() } };
    expect([...overlay(scene, { edge: ["a1", "a0"] }, hidden).active]).toEqual([]);
  });
});

describe("edgePath", () => {
  const merged = drawing([edge(0, 0, 1, "s:a0>a1", [[30, 30], [33, 30], [36, 30], [39, 30]], {
    pos: "s,28,30 e,42,30 30,30 33,30 36,30 39,30",
    _hdraw_: [{ op: "P", points: [[39, 31], [41, 30], [39, 29]] }],
    _tdraw_: [{ op: "P", points: [[30, 31], [28, 30], [30, 29]] }],
  })]).edges.get("s:a0>a1")!;

  it("extends the bare end of a merged pointer and keeps only the arrowhead it points with", () => {
    const forward = edgePath(merged, false);
    expect(forward.segments[0]?.lead).toEqual([28, -30]);
    expect(forward.segments[0]?.trail).toBeNull();
    expect(forward.arrows).toEqual(merged.head);
    expect([forward.start, forward.end]).toEqual([[28, -30], [39, -30]]);

    const reversed = edgePath(merged, true);
    expect(reversed.segments[0]?.lead).toBeNull();
    expect(reversed.segments[0]?.trail).toEqual([42, -30]);
    expect(reversed.arrows).toEqual(merged.tail);
  });

  it("draws ordinary edges exactly as laid out", () => {
    const plain = drawing([edge(0, 0, 1, "s:a0>a1", [[30, 30], [33, 30], [36, 30], [39, 30]])]).edges.get("s:a0>a1")!;
    const path = edgePath(plain, false);
    expect([path.segments[0]?.lead, path.segments[0]?.trail]).toEqual([null, null]);
    expect(path.arrows).toEqual(plain.head);
  });
});
