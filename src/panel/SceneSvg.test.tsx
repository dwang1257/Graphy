import { Graphviz } from "@hpcc-js/wasm-graphviz";
import { Window } from "happy-dom";
import { options, render, type VNode } from "preact";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { buildPanes } from "../core/build.js";
import { emitDot } from "../core/dot/emit.js";
import { PLACEHOLDER } from "../core/dot/paintRoles.js";
import { frameView, planLayouts, unionModel } from "../core/layoutPlan.js";
import { initialTopology, sceneModel } from "../core/scene.js";
import { buildTrace, type TraceFrame } from "../core/trace.js";
import { TRACE_SENTINEL } from "../core/traceWire.js";
import type { GraphModel, Pane, StructureKind } from "../core/types.js";
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, THEME_COLORS, type Layout } from "../settings/schema.js";
import { parseDrawing, type Drawing } from "./drawing.js";
import { LIGHT_INK, NODE_OUTLINE } from "./imageInk.js";
import { SceneSvg } from "./SceneSvg.js";
import { svgPaint, type SvgPaint } from "./svgPaint.js";
import type { SceneVisibility } from "./traceOverlay.js";

const PLACEHOLDER_PAINT: SvgPaint = { colors: { ...PLACEHOLDER }, nodeImage: null };
const DRAWN = "ellipse, polygon, polyline, path, text";
const ATTRS = ["fill", "stroke", "stroke-width", "stroke-dasharray", "cx", "cy", "rx", "ry", "points", "d", "x", "y", "text-anchor", "font-size"];

let graphviz: Graphviz;
let dom: Window;

beforeAll(async () => {
  graphviz = await Graphviz.load();
});

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function modelOf(input: string, types: string[], override?: StructureKind, layout: Layout = DEFAULT_LAYOUT): GraphModel {
  const result = buildPanes(input, { method: "", params: types.map((type, i) => ({ name: `x${i}`, type })) }, { showIndices: layout.showMatrixIndices, override });
  return sceneModel(result.panes, initialTopology(result.panes), { showTerminal: layout.showListTerminal, showNullChildren: layout.showNullChildren });
}

function signature(root: Element, tidyCells: boolean): string[] {
  return [...root.querySelectorAll(DRAWN)].map((el) => {
    const attrs = Object.fromEntries(ATTRS.flatMap((name) => (el.hasAttribute(name) ? [[name, el.getAttribute(name)!]] : [])));
    const cell = el.closest("a");
    if (tidyCells && cell && el.tagName.toLowerCase() === "text") {
      const xs = (cell.querySelector("polygon")?.getAttribute("points") ?? "").trim().split(/\s+/).map((p) => Number(p.split(",")[0]));
      attrs.x = String(Math.round((Math.min(...xs) + Math.max(...xs)) * 50) / 100);
      attrs["text-anchor"] = "middle";
    }
    if (attrs.stroke === "transparent") attrs.stroke = "none";
    return `${el.tagName.toLowerCase()} ${JSON.stringify(attrs)} ${el.tagName.toLowerCase() === "text" ? el.textContent : ""}`;
  });
}

function compare(model: GraphModel, layout: Layout = DEFAULT_LAYOUT): void {
  const dot = emitDot(model, { layout });
  const reference = new dom.DOMParser().parseFromString(graphviz.layout(dot, "svg", model.engine ?? "dot"), "image/svg+xml").documentElement as unknown as Element;
  const drawing = parseDrawing(graphviz.layout(dot, "json", model.engine ?? "dot"), model);
  const container = document.createElement("div") as unknown as HTMLElement;
  render(<SceneSvg drawing={drawing} visibility={null} frame={null} paint={PLACEHOLDER_PAINT} />, container);
  const ours = container.querySelector("svg")!;
  for (const name of ["width", "height", "viewBox"]) expect(ours.getAttribute(name)).toBe(reference.getAttribute(name));
  expect(ours.querySelector("g.graph")?.getAttribute("transform")).toBe(reference.querySelector("g.graph")?.getAttribute("transform")?.replace("scale(1 1) rotate(0) ", ""));
  expect(signature(ours, false)).toEqual(signature(reference, true));
  const titles = (root: Element, selector: string): string[] => [...root.querySelectorAll(selector)].filter((g) => g.querySelector(DRAWN)).map((g) => g.getAttribute("data-graphy-title") ?? g.querySelector("title")?.textContent ?? "");
  expect(titles(ours, "g.node, g.edge")).toEqual(titles(reference, "g.node, g.edge"));
  const hrefs = (root: Element): string[] => [...root.querySelectorAll("a")].map((a) => a.getAttribute("data-graphy-href") ?? a.getAttribute("xlink:href") ?? "");
  expect(hrefs(ours)).toEqual(hrefs(reference));
  render(null, container);
}

describe("SceneSvg matches Graphviz's own svg output", () => {
  it("draws binary trees", () => {
    compare(modelOf("[4,2,7,1,3,6,9]", ["TreeNode"]));
    compare(modelOf("[1,null,2,3,null,4,5]", ["TreeNode"]));
  });

  it("draws null children markers and other node shapes", () => {
    for (const nodeShape of ["square", "diamond"] as const) {
      const layout = { ...DEFAULT_LAYOUT, nodeShape, showNullChildren: true, edgeStyle: "dashed" as const };
      compare(modelOf("[1,null,2,3]", ["TreeNode"], undefined, layout), layout);
    }
  });

  it("draws lists with terminals, cycles and random pointers", () => {
    compare(modelOf("[1,2,3,4,5,6]", ["ListNode"]));
    compare(modelOf("[3,2,0,-4]\n1", ["ListNode", "int"]));
    compare(modelOf("[[7,null],[13,0],[11,4],[10,2],[1,0]]", ["Node"], "random-list"));
    compare(modelOf("[1,2,4]\n[1,3,4]", ["ListNode", "ListNode"]));
  });

  it("draws grids with cell links and centered values", () => {
    compare(modelOf('[["1","1","0"],["0","12345","1"]]', ["List[List[str]]"], "matrix"));
    const layout = { ...DEFAULT_LAYOUT, showMatrixIndices: false };
    compare(modelOf("[[1,2],[3]]", ["List[List[int]]"], "matrix", layout), layout);
  });

  it("draws directed, weighted and undirected graphs", () => {
    compare(modelOf("4\n[[1,0],[2,0],[3,1],[3,2]]", ["int", "List[List[int]]"]));
    compare(modelOf("[[2,1,1],[2,3,1],[3,4,1]]\n4\n2", ["List[List[int]]", "int", "int"], "graph"));
    compare(modelOf("[[1,2],[0,3],[1,4],[2,3],[1,3]]", ["List[List[int]]"], "directed-graph"));
    compare(modelOf("[[2,4],[1,3],[2,4],[1,3]]", ["Node"]));
  });

  it("draws n-ary trees and arrowless edges", () => {
    compare(modelOf("[1,null,3,2,4,null,5,6]", ["Node"], "nary-tree"));
    const layout = { ...DEFAULT_LAYOUT, showArrowheads: false };
    compare(modelOf("[1,2,3]", ["ListNode"], undefined, layout), layout);
  });
});

interface Traced {
  frames: TraceFrame[];
  drawing: Drawing;
  visibility: (index: number) => SceneVisibility;
}

function traced(input: string, types: string[], steps: string, override?: StructureKind): Traced {
  const { panes } = buildPanes(input, { method: "", params: types.map((type, i) => ({ name: `x${i}`, type })) }, { override });
  const frames = buildTrace(`${TRACE_SENTINEL}0 ${steps}`, panes).frames;
  const plan = planLayouts(frames.map((frame) => frame.topology));
  expect(plan.segments).toHaveLength(1);
  const options = { showTerminal: true, showNullChildren: false };
  const union = unionModel(panes as Pane[], plan.segments[0]!, options);
  const drawing = parseDrawing(graphviz.layout(emitDot(union.model, { layout: DEFAULT_LAYOUT }), "json", "dot"), union.model);
  return { frames, drawing, visibility: (index) => ({ dynamic: union.dynamic, view: frameView(panes, union, frames[index]!.topology, options) }) };
}

function draw(drawing: Drawing, visibility: SceneVisibility | null, frame: TraceFrame | null, paint: SvgPaint = PLACEHOLDER_PAINT): Element {
  const container = document.createElement("div") as unknown as HTMLElement;
  render(<SceneSvg drawing={drawing} visibility={visibility} frame={frame} paint={paint} />, container);
  return container.querySelector("svg")!;
}

const shownTitles = (svg: Element, selector: string): string[] =>
  [...svg.querySelectorAll(selector)].filter((el) => !el.hasAttribute("data-graphy-hidden")).map((el) => el.getAttribute("data-graphy-title") ?? "").sort();

describe("SceneSvg trace frames", () => {
  it("flips a reversed pointer in place with one arrowhead and keeps every node where it was", () => {
    const { frames, drawing, visibility } = traced("[1,2,3]", ["ListNode"], "0>- 1>0 2>1");
    const first = draw(drawing, visibility(0), frames[0]!);
    expect(shownTitles(first, "g.edge")).toEqual(["a0->a1", "a1->a2", "a2->a2~"]);
    const last = draw(drawing, visibility(frames.length - 1), frames.at(-1)!);
    expect(shownTitles(last, "g.edge")).toEqual(["a0->a0~", "a1->a0", "a2->a1"]);
    expect(shownTitles(last, "g.node")).toEqual(["a0", "a0~", "a1", "a2"]);
    const flipped = [...last.querySelectorAll("g.edge")].find((edge) => edge.getAttribute("data-graphy-title") === "a1->a0")!;
    expect(flipped.querySelectorAll("polygon")).toHaveLength(1);
    expect(flipped.querySelector("path")?.getAttribute("d")).toMatch(/L-?[\d.]+,-?[\d.]+$/);
    const centers = (svg: Element): string[] => [...svg.querySelectorAll("g.node ellipse")].map((el) => `${el.getAttribute("cx")},${el.getAttribute("cy")}`);
    expect(centers(last)).toEqual(centers(first));
  });

  it("marks states, rewrites labels and badges pointers on the shown frame", () => {
    const { frames, drawing, visibility } = traced("[1,2]", ["ListNode"], "@p=1,1 1=9");
    const svg = draw(drawing, visibility(2), frames[2]!);
    const node = [...svg.querySelectorAll("g.node")].find((el) => el.getAttribute("data-graphy-title") === "a1")!;
    expect(node.getAttribute("data-graphy-state")).toBe("visited current");
    expect(node.querySelector("text")?.textContent).toBe("9");
    expect([...svg.querySelectorAll(".graphy-pointer")].map((el) => el.textContent)).toEqual(["p"]);
  });

  it("paints a pointer that closes a cycle in the cycle color", () => {
    const { frames, drawing, visibility } = traced("[1,2,3]", ["ListNode"], "2>0");
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    const svg = draw(drawing, visibility(1), frames[1]!, paint);
    const back = [...svg.querySelectorAll("g.edge")].find((el) => el.getAttribute("data-graphy-title") === "a2->a0")!;
    expect(back.querySelector("path")?.getAttribute("stroke")).toBe(THEME_COLORS.light.cycleColor);
    const before = draw(drawing, visibility(0), frames[0]!, paint);
    const forward = [...before.querySelectorAll("g.edge")].find((el) => el.getAttribute("data-graphy-title") === "a0->a1")!;
    expect(forward.querySelector("path")?.getAttribute("stroke")).toBe(DEFAULT_SETTINGS.light.edgeColor);
  });

  it("rewrites grid cells centered with their fill role", () => {
    const { frames, drawing, visibility } = traced("[[2,0],[1,1]]", ["List[List[int]]"], "0.1=2 @r=0.0", "matrix");
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    const svg = draw(drawing, visibility(2), frames[2]!, paint);
    const [held, written] = [...svg.querySelectorAll("a")];
    expect(held?.getAttribute("data-graphy-href")).toBe("graphy://cell/a/0/0");
    expect(held?.getAttribute("data-graphy-state")).toBe("current pointer");
    expect(written?.querySelector("text")?.textContent).toBe("2");
    expect(written?.querySelector("polygon")?.getAttribute("data-graphy-fill")).toBe("cellFill");
    expect(written?.querySelector("text")?.getAttribute("text-anchor")).toBe("middle");
  });

  it("fills node shapes with the node image and inks every label", () => {
    const model = modelOf("[1,2]", ["ListNode"]);
    const drawing = parseDrawing(graphviz.layout(emitDot(model, { layout: DEFAULT_LAYOUT }), "json", "dot"), model);
    const svg = draw(drawing, null, null, svgPaint("dark", DEFAULT_SETTINGS.dark, "blob:node", LIGHT_INK));
    expect(svg.querySelector("#graphy-node-bg image")?.getAttribute("href")).toBe("blob:node");
    expect(svg.getAttribute("data-graphy-image-tone")).toBe("dark");
    const ellipse = svg.querySelector("g.node ellipse")!;
    expect([ellipse.getAttribute("fill"), ellipse.getAttribute("stroke"), ellipse.getAttribute("data-graphy-fill")]).toEqual(["url(#graphy-node-bg)", NODE_OUTLINE, "rootFill"]);
    expect(new Set([...svg.querySelectorAll("text")].map((text) => text.getAttribute("fill")))).toEqual(new Set([LIGHT_INK]));
    const plain = draw(drawing, null, null, svgPaint("dark", DEFAULT_SETTINGS.dark, null, undefined));
    expect(plain.querySelector("#graphy-node-bg")).toBeNull();
    expect(plain.hasAttribute("data-graphy-image-tone")).toBe(false);
  });
});

function countRenders(name: string, run: () => void): number {
  let count = 0;
  const previous = options.vnode;
  options.vnode = (vnode: VNode) => {
    if (typeof vnode.type === "function" && vnode.type.name === name) count += 1;
    previous?.(vnode);
  };
  try {
    run();
  } finally {
    options.vnode = previous;
  }
  return count;
}

describe("SceneSvg re-renders", () => {
  it("re-renders only the grid cells a trace step changes and matches a fresh render", () => {
    const { frames, drawing, visibility } = traced("[[2,1,1],[1,1,0],[0,1,1]]", ["List[List[int]]"], "@r=0.0 @r=0.1 1.1=2 @r=-", "matrix");
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    const container = document.createElement("div") as unknown as HTMLElement;
    const show = (index: number): void => render(<SceneSvg drawing={drawing} visibility={visibility(index)} frame={frames[index]!} paint={paint} />, container);
    expect(countRenders("CellViewImpl", () => show(0))).toBe(9);
    expect([1, 2, 3, 4].map((index) => countRenders("CellViewImpl", () => show(index)))).toEqual([1, 2, 1, 1]);
    for (const index of [0, 2, 3, 4, 1]) {
      show(index);
      expect(container.innerHTML).toBe(draw(drawing, visibility(index), frames[index]!, paint).outerHTML);
    }
    render(null, container);
  });
});
