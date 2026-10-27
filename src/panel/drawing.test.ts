import { describe, expect, it } from "vitest";

import type { GraphModel } from "../core/types.js";
import { parseDrawing } from "./drawing.js";

const tree: GraphModel = { kind: "binary-tree", directed: true, nodes: [], edges: [], ranks: [] };

describe("parseDrawing", () => {
  it("sizes the page like Graphviz and flips y into svg coordinates", () => {
    const json = { _draw_: [{ op: "P", points: [[-14.4, -14.4], [-14.4, 50.4], [150.15, 50.4], [150.15, -14.4]] }], objects: [] };
    expect(parseDrawing(JSON.stringify(json), tree)).toMatchObject({ width: 165, height: 65, translate: [14.4, 50.4] });
    expect(parseDrawing(JSON.stringify({ bb: "0,0,100,40", pad: "0.2", objects: [] }), tree)).toMatchObject({ width: 129, height: 69, translate: [14.4, 54.4] });
  });

  it("tracks pen state per object and turns fully transparent colors into none", () => {
    const objects = [{
      _gvid: 0,
      name: "a0",
      _draw_: [{ op: "S", style: "setlinewidth(1.4)" }, { op: "S", style: "dashed" }, { op: "c", color: "#fffffe00" }, { op: "C", color: "#ab0001" }, { op: "E", rect: [18, 18, 18, 18] }],
      _ldraw_: [{ op: "F", size: 16, face: "x" }, { op: "c", color: "#ab0003" }, { op: "T", pt: [18, 13.2], align: "l", text: "1" }],
    }];
    const node = parseDrawing(JSON.stringify({ bb: "0,0,36,36", objects }), tree).nodes.get("a0")!;
    expect(node.items).toEqual([
      { kind: "ellipse", cx: 18, cy: -18, rx: 18, ry: 18, fill: "#ab0001", stroke: "none", width: 1.4, dash: "5,2" },
      { kind: "text", x: 18, y: -13.2, anchor: "start", size: 16, fill: "#ab0003", text: "1" },
    ]);
  });

  it("orders items the way Graphviz emits them: each node, then its out edges after their heads", () => {
    const objects = [{ _gvid: 0, name: "rank", nodes: [1, 2] }, ...["a0", "a1", "a2"].map((name, i) => ({ _gvid: i + 1, name, _draw_: [{ op: "E", rect: [i, 0, 1, 1] }] }))];
    const edge = (gvid: number, tail: number, head: number) => ({ _gvid: gvid, tail, head, id: `e${gvid}`, _draw_: [{ op: "b", points: [[0, 0], [1, 1]] }] });
    const drawing = parseDrawing(JSON.stringify({ bb: "0,0,1,1", objects, edges: [edge(0, 1, 3), edge(1, 2, 1)] }), tree);
    expect(drawing.items.map((item) => (item.kind === "node" ? item.node.id : item.edge.id))).toEqual(["a0", "a2", "e0", "a1", "e1"]);
    expect(drawing.edges.get("e1")).toMatchObject({ from: "a1", to: "a0" });
  });

  it("reads arrow tips from the edge position", () => {
    const objects = [{ _gvid: 0, name: "a0" }, { _gvid: 1, name: "a1" }];
    const edges = [{ _gvid: 0, tail: 0, head: 1, id: "s:a0>a1", pos: "s,1,2 e,9,2 2,2 4,2 6,2 8,2", _draw_: [{ op: "b", points: [[2, 2], [8, 2]] }] }];
    expect(parseDrawing(JSON.stringify({ bb: "0,0,1,1", objects, edges }), tree).edges.get("s:a0>a1")).toMatchObject({ start: [1, -2], end: [9, -2] });
  });

  it("groups grid cells with their links only when every cell is accounted for", () => {
    const matrix = { showIndices: false, rows: [[{ text: "1", filled: true }, { text: "0", filled: false }]] };
    const model: GraphModel = { ...tree, kind: "matrix", nodes: [{ id: "b_grid", label: "", role: "normal", matrix }] };
    const cell = (x: number, fill: string, text: string) => [
      { op: "C", color: fill }, { op: "P", points: [[x, 0], [x, 26], [x + 26, 26], [x + 26, 0]] },
      { op: "p", points: [[x, 0], [x, 26], [x + 26, 26], [x + 26, 0]] },
      { op: "T", pt: [x + 8, 6], align: "l", text },
    ];
    const both = [{ _gvid: 0, name: "b_grid", _ldraw_: [...cell(0, "#ab000b", "1"), ...cell(26, "#ab000c", "0")] }];
    const items = parseDrawing(JSON.stringify({ bb: "0,0,52,26", objects: both }), model).nodes.get("b_grid")!.items;
    expect(items.map((item) => (item.kind === "cell" ? [item.id, item.href] : item.kind))).toEqual([["b0.0", "graphy://cell/b/0/0"], ["b0.1", "graphy://cell/b/0/1"]]);
    const text = items[0]!.kind === "cell" ? items[0]!.prims[2] : undefined;
    expect(text).toMatchObject({ kind: "text", x: 13, anchor: "middle" });

    const one = [{ _gvid: 0, name: "b_grid", _ldraw_: cell(0, "#ab000b", "1") }];
    expect(parseDrawing(JSON.stringify({ bb: "0,0,26,26", objects: one }), model).nodes.get("b_grid")!.items.some((item) => item.kind === "cell")).toBe(false);
  });
});
