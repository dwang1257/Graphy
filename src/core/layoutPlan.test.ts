import { describe, expect, it } from "vitest";

import { frameView, planLayouts, unionModel } from "./layoutPlan.js";
import { parseGraph } from "./parse/graph.js";
import { parseRandomList } from "./parse/randomList.js";
import { edgeIds, initialTopology, sceneModel, type SceneOptions, type SceneTopology } from "./scene.js";
import { buildTrace } from "./trace.js";
import { TRACE_SENTINEL } from "./traceWire.js";
import type { GraphModel, Links, Pane } from "./types.js";

const opts: SceneOptions = { showTerminal: true, showNullChildren: false };

function treePane(values: Array<number | null>, id = "a"): Pane {
  const nodes: GraphModel["nodes"] = [];
  const links: Links = {};
  values.forEach((value, i) => {
    if (value === null) return;
    nodes.push({ id: `${id}${i}`, label: String(value), role: i === 0 ? "root" : "normal" });
    links[`${id}${i}`] = {};
  });
  values.forEach((value, i) => {
    if (value === null || i === 0) return;
    const parent = `${id}${Math.floor((i - 1) / 2)}`;
    links[parent]![i % 2 === 1 ? "left" : "right"] = `${id}${i}`;
  });
  return { id, title: "root", model: { kind: "binary-tree", directed: true, nodes, edges: [], ranks: [], links } };
}

function listPane(values: number[], id = "a", title = "head"): Pane {
  const ids = values.map((_, i) => `${id}${i}`);
  const links: Links = Object.fromEntries(ids.map((node, i) => [node, ids[i + 1] ? { next: ids[i + 1] } : {}]));
  return {
    id,
    title,
    model: {
      kind: "linked-list",
      directed: true,
      nodes: values.map((v, i) => ({ id: ids[i]!, label: String(v), role: i === 0 ? "root" : "normal" })),
      edges: [],
      ranks: [],
      links,
      listGroups: [ids],
    },
  };
}

function frames(panes: Pane[], ...steps: string[]): SceneTopology[] {
  return buildTrace(`${TRACE_SENTINEL}0 ${steps.join(" ")}`, panes).frames.map((frame) => frame.topology);
}

function edgesOf(model: GraphModel): string[] {
  return model.edges.filter((edge) => edge.role !== "spine").map((edge) => `${edge.from}>${edge.to}${edge.both ? "<" : ""}${"constraint" in edge ? "~" : ""}`);
}

function shown(panes: Pane[], topologies: SceneTopology[], index: number): { nodes: string[]; edges: string[] } {
  const plan = planLayouts(topologies);
  const union = unionModel(panes, plan.segments[plan.segmentAt[index]!]!, opts);
  const view = frameView(panes, union, topologies[index]!, opts);
  return {
    nodes: [...view.nodes].filter((id) => union.dynamic.has(id) && union.model.nodes.some((node) => node.id === id && node.role !== "spine")).sort(),
    edges: [...view.edges].map(([id, edge]) => `${id}${edge.reversed ? " reversed" : ""}`).sort(),
  };
}

describe("planLayouts", () => {
  it("lays a single topology out exactly like the static scene", () => {
    const cases: Pane[][] = [
      [treePane([1, 2, 3, null, 4])],
      [listPane([1, 2, 3])],
      [listPane([1, 2]), listPane([3], "b", "other")],
      [{ id: "a", title: "head", model: parseRandomList([[1, 1], [2, 0]], "head", "a") }],
    ];
    for (const panes of cases) {
      const topology = initialTopology(panes);
      const plan = planLayouts([topology]);
      expect(plan.segments).toHaveLength(1);
      expect(unionModel(panes, plan.segments[0]!, opts).model).toEqual(sceneModel(panes, topology, opts));
    }
  });

  it("keeps a cyclic list identical to its static scene", () => {
    const pane = listPane([1, 2, 3]);
    const topology = initialTopology([pane]);
    const cyclic = { ...topology, links: { ...topology.links, a2: { next: "a1" } } };
    expect(unionModel([pane], planLayouts([cyclic]).segments[0]!, opts).model).toEqual(sceneModel([pane], cyclic, opts));
  });

  it("pins a reversed list to its original row and draws flipped pointers on the same edges", () => {
    const panes = [listPane([1, 2, 3])];
    const topologies = frames(panes, "0>-", "1>0", "2>1");
    const plan = planLayouts(topologies);
    expect(plan.segments).toHaveLength(1);
    const union = unionModel(panes, plan.segments[0]!, opts);
    expect(edgesOf(union.model)).toEqual(["a0>a1<", "a1>a2<", "a2>a2~", "a0~>a0<"]);
    expect(union.model.ranks).toContainEqual({ ids: ["a0~", "a0", "a1", "a2", "a2~"] });

    expect(shown(panes, topologies, 0)).toEqual({ nodes: ["a0", "a1", "a2", "a2~"], edges: ["s:a0>a1", "s:a1>a2", "s:a2>a2~"] });
    expect(shown(panes, topologies, 1).edges).toEqual(["s:a0~>a0 reversed", "s:a1>a2", "s:a2>a2~"]);
    expect(shown(panes, topologies, 2).edges).toEqual(["s:a0>a1 reversed", "s:a0~>a0 reversed", "s:a2>a2~"]);
    expect(shown(panes, topologies, 3)).toEqual({ nodes: ["a0", "a0~", "a1", "a2"], edges: ["s:a0>a1 reversed", "s:a0~>a0 reversed", "s:a1>a2 reversed"] });
  });

  it("places nodes built during the trace where they end up and shows them as they appear", () => {
    const topologies = frames([], "+tz0=0", "+tz1=-3", "z0<z1", "+tz2=5", "z0>z2");
    const plan = planLayouts(topologies);
    expect(plan.segments).toHaveLength(1);
    const union = unionModel([], plan.segments[0]!, opts);
    expect(edgesOf(union.model)).toEqual(["z0>z1", "z0>z2"]);
    expect(shown([], topologies, 1)).toEqual({ nodes: ["z0"], edges: [] });
    expect(shown([], topologies, 2)).toEqual({ nodes: ["z0", "z1"], edges: [] });
    expect(shown([], topologies, 3)).toEqual({ nodes: ["z0", "z1"], edges: ["s:z0>z1"] });
    expect(shown([], topologies, 5).edges).toEqual(["s:z0>z1", "s:z0>z2"]);
  });

  it("starts a new layout when a tree child changes side or parent", () => {
    const panes = [treePane([4, 2, 7, 1, 3])];
    const swapped = frames(panes, "@r=0", "0<2,0>1", "@r=1");
    expect(planLayouts(swapped).segmentAt).toEqual([0, 0, 1, 1]);

    const moved = frames(panes, "1>-", "2<4");
    expect(planLayouts(moved).segmentAt).toEqual([0, 0, 1]);
  });

  it("keeps one layout when a tree only gains children in empty slots", () => {
    const panes = [treePane([4, 2, 7])];
    const grown = frames(panes, "+tz0=5", "2<z0", "1>-", "1>-,0<1");
    expect(planLayouts(grown).segmentAt.every((segment) => segment === 0)).toBe(true);
  });

  it("routes pointers between list rows as non-constraining edges without splitting the layout", () => {
    const panes = [listPane([1, 2]), listPane([3, 4], "b", "list2")];
    const merged = frames(panes, "0>b0", "b0>1");
    const plan = planLayouts(merged);
    expect(plan.segments).toHaveLength(1);
    expect(edgesOf(unionModel(panes, plan.segments[0]!, opts).model)).toEqual(expect.arrayContaining(["a0>b0~", "b0>a1~"]));
    expect(shown(panes, merged, 2).edges).toEqual(["s:a0>b0", "s:a1>a1~", "s:b0>a1", "s:b1>b1~"]);
  });

  it("keeps the first frame's list rows and titles when a new node points into one", () => {
    const panes = [listPane([1, 2]), listPane([3, 4], "b", "list2")];
    const topologies = frames(panes, "+lz0=0", "z0>0", "0>b0");
    const union = unionModel(panes, planLayouts(topologies).segments[0]!, opts);
    expect(union.model.nodes.filter((node) => node.role === "title").map((node) => node.id)).toEqual(["t_a", "t_b"]);
    expect(union.model.ranks).toContainEqual({ ids: ["t_a", "a0", "a1", "a1~"] });
    expect(edgesOf(union.model)).toEqual(expect.arrayContaining(["z0>a0~", "a0>b0~"]));
  });

  it("does not merge opposite pointers that exist at the same time", () => {
    const panes = [listPane([1, 2])];
    const topologies = frames(panes, "1>0");
    const union = unionModel(panes, planLayouts(topologies).segments[0]!, opts);
    expect(edgesOf(union.model)).toEqual(["a0>a1", "a1>a1~", "a1>a0~"]);
    expect(shown(panes, topologies, 1).edges).toEqual(["s:a0>a1", "s:a1>a0"]);
  });

  it("starts a new layout when n-ary children are reordered but not when one is appended", () => {
    const pane: Pane = {
      id: "a",
      title: "root",
      model: {
        kind: "nary-tree",
        directed: true,
        nodes: [{ id: "a0", label: "1", role: "root" }, { id: "a1", label: "2", role: "normal" }, { id: "a2", label: "3", role: "normal" }],
        edges: [],
        ranks: [],
        links: { a0: { children: ["a1", "a2"] }, a1: {}, a2: {} },
      },
    };
    expect(planLayouts(frames([pane], "+nz0=9", "0*1|2|z0")).segmentAt).toEqual([0, 0, 0]);
    expect(planLayouts(frames([pane], "0*2|1")).segmentAt).toEqual([0, 1]);
  });

  it("keeps graph and grid traces on their one layout", () => {
    const graph: Pane = { id: "a", title: "edges", model: parseGraph([[0, 1], [1, 2]], "a", { name: "edges" }) };
    const topologies = buildTrace(`${TRACE_SENTINEL}0 @u=$0 @u=$1`, [graph]).frames.map((frame) => frame.topology);
    const plan = planLayouts(topologies);
    expect(plan.segments).toHaveLength(1);
    const union = unionModel([graph], plan.segments[0]!, opts);
    expect(union.dynamic.size).toBe(0);
    expect(edgeIds(union.model.edges)).toEqual(edgeIds(sceneModel([graph], topologies[0]!, opts).edges));
  });

  it("hides deleted nodes and the edges into them", () => {
    const panes = [listPane([1, 2, 3])];
    const topologies = frames(panes, "0>2,!1");
    expect(shown(panes, topologies, 1)).toEqual({ nodes: ["a0", "a2", "a2~"], edges: ["s:a0>a2", "s:a2>a2~"] });
    expect(shown(panes, topologies, 0).nodes).toEqual(["a0", "a1", "a2", "a2~"]);
  });
});
