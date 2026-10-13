import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS } from "../settings/schema.js";
import { emitDot } from "./dot/emit.js";
import { parseNaryTree } from "./parse/naryTree.js";
import { initialTopology, layoutKeyOf, sceneModel } from "./scene.js";
import { buildTrace, parseAutoLine } from "./trace.js";
import { TRACE_SENTINEL } from "./traceWire.js";
import type { Pane } from "./types.js";

function pane(values: Array<number | null> = [1, null, 3, 2, 4, null, 5, 6], id = "a"): Pane {
  return { id, title: "root", model: parseNaryTree(values, "root", id) };
}

const auto = (...steps: string[]): string => `${TRACE_SENTINEL}0 ${steps.join(" ")}`;

describe("N-ary scene", () => {
  it("places children in order on their own depth without binary scaffolding", () => {
    const panes = [pane()];
    const model = sceneModel(panes, initialTopology(panes), { showTerminal: true, showNullChildren: true });

    expect(model.kind).toBe("nary-tree");
    expect(model.nodes.map((node) => `${node.id}:${node.role}`)).toEqual([
      "a0:root", "a1:normal", "a2:normal", "a3:normal", "a4:normal", "a5:normal",
    ]);
    expect(model.edges.map((edge) => `${edge.from}>${edge.to}:${edge.role}`)).toEqual([
      "a0>a1:normal", "a0>a2:normal", "a0>a3:normal", "a1>a4:normal", "a1>a5:normal",
    ]);
    expect(model.ranks.map((rank) => rank.ids.join(","))).toEqual(["a1,a2,a3", "a4,a5"]);
    expect(emitDot(model, { layout: DEFAULT_SETTINGS.layout })).toContain('ordering="out"');
  });

  it("keys the layout on the ordered visible children", () => {
    const topology = initialTopology([pane()]);
    expect(layoutKeyOf(topology)).toContain("a0:1:a1,a2,a3|a1:3:a4,a5|a2:2:");
  });
});

describe("N-ary traces", () => {
  it("parses allocations, argument bindings and child lists", () => {
    expect(parseAutoLine(auto(":n=root", "+nz0=7,z0*1|z1", "z0*-", "3*b2"))).toEqual([
      [{ t: "arg", kind: "nary", pane: "a", name: "root", labels: null }],
      [{ t: "alloc", kind: "nary", ref: "z0", label: "7" }, { t: "children", ref: "z0", to: ["a1", "z1"] }],
      [{ t: "children", ref: "z0", to: [] }],
      [{ t: "children", ref: "a3", to: ["b2"] }],
    ]);
  });

  it("grows a cloned tree as children are appended and dims what the result cannot reach", () => {
    const trace = buildTrace(auto(":n=root", "@root=0,0", "+nz0=1", "+nz1=3", "z0*z1", "+nz2=2", "z0*z1|z2", "^z0"), [pane()]);
    const last = trace.frames.at(-1)!;

    expect(last.topology.links.z0).toEqual({ children: ["z1", "z2"] });
    expect(last.layoutKey).toContain("z0:1:z1,z2");
    expect(last.current).toBe("z0");
    expect(last.dimmed).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
    const panes = [pane()];
    const scene = sceneModel(panes, last.topology, { showTerminal: true, showNullChildren: false });
    expect(scene.edges.filter((edge) => edge.from === "z0").map((edge) => edge.to)).toEqual(["z1", "z2"]);
  });

  it("removes and reorders children and ignores links to non N-ary nodes", () => {
    const trace = buildTrace(auto("0*3|1", "0*3|9", "1*-"), [pane()]);
    const frames = trace.frames.map((frame) => frame.topology.links);

    expect(frames[1]?.a0).toEqual({ children: ["a3", "a1"] });
    expect(frames[2]?.a0).toEqual({ children: ["a3"] });
    expect(frames[3]?.a1).toEqual({ children: [] });
  });
});
