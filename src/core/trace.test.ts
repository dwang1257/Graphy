import { describe, expect, it } from "vitest";

import { parseGraph } from "./parse/graph.js";
import { parseLinkedLists } from "./parse/linkedList.js";
import { parseRandomList } from "./parse/randomList.js";
import { buildTrace, EMPTY_TRACE, MAX_TRACE_FRAMES, parseAutoLine } from "./trace.js";
import { TRACE_SENTINEL } from "./traceWire.js";
import type { GraphModel, Links, Pane } from "./types.js";

const S = TRACE_SENTINEL;

function tree(id = "a"): Pane {
  const links: Links = {
    [`${id}0`]: { left: `${id}1`, right: `${id}2` },
    [`${id}1`]: {},
    [`${id}2`]: {},
  };
  const model: GraphModel = {
    kind: "binary-tree",
    directed: true,
    nodes: [
      { id: `${id}0`, label: "4", role: "root" },
      { id: `${id}1`, label: "2", role: "normal" },
      { id: `${id}2`, label: "7", role: "normal" },
    ],
    edges: [],
    ranks: [],
    links,
  };
  return { id, title: "root", model };
}

function list(id = "a"): Pane {
  const model: GraphModel = {
    kind: "linked-list",
    directed: true,
    nodes: [
      { id: `${id}0`, label: "1", role: "root" },
      { id: `${id}1`, label: "2", role: "normal" },
      { id: `${id}2`, label: "3", role: "normal" },
    ],
    edges: [],
    ranks: [],
    links: { [`${id}0`]: { next: `${id}1` }, [`${id}1`]: { next: `${id}2` }, [`${id}2`]: {} },
    listGroups: [[`${id}0`, `${id}1`, `${id}2`]],
  };
  return { id, title: "head", model };
}

const grid: Pane = {
  id: "b",
  title: "grid",
  model: {
    kind: "matrix",
    directed: false,
    nodes: [],
    edges: [],
    ranks: [],
    matrix: { showIndices: true, rows: [[{ text: "1", filled: true }, { text: "0", filled: false }]] },
  },
};

const graph: Pane = { id: "b", title: "prerequisites", model: parseGraph([[1, 0], [2, 1]], "b", { name: "prerequisites" }) };

const auto = (...steps: string[]) => `${S}0 ${steps.join(" ")}`;

describe("parseAutoLine", () => {
  it("parses every op form with implicit pane a and the pointer name table", () => {
    expect(parseAutoLine(auto("0,b3,2.1,b0.1", "+tz0=5,+lz1=a=b", "@node=0,@node=b1,@=2.1,@node=-,@1=0", "&+1,&-b2", "!3,^z0,^-", "1=x<y,0<1,0>-,b2>z0"))).toEqual([
      [{ t: "visit", ref: "a0" }, { t: "visit", ref: "b3" }, { t: "visit", ref: "a2.1" }, { t: "visit", ref: "b0.1" }],
      [{ t: "alloc", kind: "tree", ref: "z0", label: "5" }, { t: "alloc", kind: "list", ref: "z1", label: "a=b" }],
      [
        { t: "pointer", name: "node", to: "a0" },
        { t: "pointer", name: "node", to: "b1" },
        { t: "pointer", name: null, to: "a2.1" },
        { t: "pointer", name: "node", to: null },
      ],
      [{ t: "front", add: true, ref: "a1" }, { t: "front", add: false, ref: "b2" }],
      [{ t: "del", ref: "a3" }, { t: "result", ref: "z0" }, { t: "result", ref: null }],
      [
        { t: "value", ref: "a1", label: "x<y" },
        { t: "link", ref: "a0", side: "<", to: "a1" },
        { t: "link", ref: "a0", side: ">", to: null },
        { t: "link", ref: "b2", side: ">", to: "z0" },
      ],
    ]);
  });

  it("parses grid cell values, cell frontier entries and coordinate pair pointers", () => {
    expect(parseAutoLine(auto("1.2=7,b0.1=#", "&+1.2,&-b0.1", "@r:c=1.2,@nr:nc=-"))).toEqual([
      [{ t: "value", ref: "a1.2", label: "7" }, { t: "value", ref: "b0.1", label: "#" }],
      [{ t: "front", add: true, ref: "a1.2" }, { t: "front", add: false, ref: "b0.1" }],
      [{ t: "pointer", name: "r,c", to: "a1.2" }, { t: "pointer", name: "nr,nc", to: null }],
    ]);
  });

  it("stops at the truncation marker", () => {
    expect(parseAutoLine(auto("0", "~", "1"))).toEqual([[{ t: "visit", ref: "a0" }], "~"]);
  });
});

describe("buildTrace", () => {
  it("returns no frames for empty text or text without a visible change", () => {
    expect(buildTrace("", [tree()])).toBe(EMPTY_TRACE);
    expect(buildTrace(auto("c9"), [tree()])).toBe(EMPTY_TRACE);
  });

  it("starts from the initial topology and only adds frames for visible changes", () => {
    const trace = buildTrace(auto("@root=0", "0", "0", "@root=0", "@root=1", "1"), [tree()]);
    expect(trace.frames).toHaveLength(5);
    const [first, second, third, fourth, fifth] = trace.frames;
    expect(first).toMatchObject({ visited: [], pointers: {}, dimmed: [] });
    expect(first!.current).toBeUndefined();
    expect(second).toMatchObject({ current: "a0", pointers: { root: "a0" } });
    expect(third!.visited).toEqual(["a0"]);
    expect(fourth).toMatchObject({ current: "a1", pointers: { root: "a1" } });
    expect(fifth!.visited).toEqual(["a0", "a1"]);
    expect(fifth!.layoutKey).toBe(first!.layoutKey);
    expect(fifth!.topology).toBe(first!.topology);
    expect(third!.pointers).toBe(second!.pointers);
  });

  it("sets current to the last pointer that moved in the step", () => {
    const trace = buildTrace(auto("@p=1,@q=2", "@p=-"), [tree()]);
    expect(trace.frames[1]).toMatchObject({ current: "a2", pointers: { p: "a1", q: "a2" } });
    expect(trace.frames[2]).toMatchObject({ current: "a2", pointers: { q: "a2" } });
  });

  it("marks the edge from the previously moved pointer to the one that just moved", () => {
    const trace = buildTrace(auto("@s=0", "@u=1", "@v=2", "@v=0", "@v=-", "@u=2"), [tree()]);
    expect(trace.frames.map((frame) => frame.edge)).toEqual([
      undefined, undefined, ["a0", "a1"], ["a1", "a2"], ["a1", "a0"], undefined, undefined,
    ]);
  });

  it("does not draw an edge from the last mover when the previous source moves", () => {
    const trace = buildTrace(auto("@node=0", "@nei=1", "@nei=2", "@node=1", "@nei=0"), [tree()]);
    expect(trace.frames.map((frame) => frame.edge)).toEqual([
      undefined, undefined, ["a0", "a1"], ["a0", "a2"], undefined, ["a1", "a0"],
    ]);
  });

  it("applies value writes as label overrides without changing the layout", () => {
    const trace = buildTrace(auto("1=7,2=2"), [tree()]);
    const last = trace.frames.at(-1)!;
    expect(last.labels).toEqual({ a1: "7", a2: "2" });
    expect(last.layoutKey).toBe(trace.frames[0]!.layoutKey);
  });

  it("applies links, allocations and deletions to the topology", () => {
    const trace = buildTrace(auto("+tz0=5", "1<z0", "0<-,!1"), [tree()]);
    const [, alloc, link, cut] = trace.frames;
    expect(alloc!.topology.nodes.z0).toEqual({ id: "z0", kind: "tree", label: "5", root: false });
    expect(alloc!.layoutKey).not.toBe(trace.frames[0]!.layoutKey);
    expect(link!.topology.links.a1).toEqual({ left: "z0" });
    expect(cut!.topology.links.a0).toEqual({ right: "a2" });
    expect([...cut!.topology.deleted]).toEqual(["a1"]);
    expect(trace.frames[0]!.topology.links.a0).toEqual({ left: "a1", right: "a2" });
  });

  it("revives a deleted node when it is linked again", () => {
    const trace = buildTrace(auto("0<-,!1", "2<1"), [tree()]);
    expect(trace.frames[1]!.topology.deleted.has("a1")).toBe(true);
    expect(trace.frames[2]!.topology.deleted.size).toBe(0);
    expect(trace.frames[2]!.topology.links.a2).toEqual({ left: "a1" });
  });

  it("uses > as next and < as random for list nodes", () => {
    const trace = buildTrace(auto("1>0", "2<0", "2<2", "2<-"), [list()]);
    expect(trace.frames).toHaveLength(5);
    expect(trace.frames[1]!.topology.links.a1).toEqual({ next: "a0" });
    expect(trace.frames[2]!.topology.links.a2).toEqual({ random: "a0" });
    expect(trace.frames[3]!.topology.links.a2).toEqual({ random: "a2" });
    expect(trace.frames[4]!.topology.links.a2).toEqual({});
    expect(trace.frames[2]!.layoutKey).not.toBe(trace.frames[1]!.layoutKey);
  });

  it("binds list arguments to random pointer list panes", () => {
    const pane: Pane = { id: "b", title: "head", model: parseRandomList([[1, null], [2, 0]], "head", "b") };
    const last = buildTrace(`${S}0 :l=head=1|2 0<1`, [pane]).frames.at(-1)!;
    expect(last.topology.links.b0).toEqual({ next: "b1", random: "b1" });
  });

  it("dims nodes the returned node cannot reach", () => {
    expect(buildTrace(auto("^2"), [tree()]).frames[1]).toMatchObject({ current: "a2", dimmed: ["a0", "a1"] });
    expect(buildTrace(auto("^-"), [tree()]).frames[1]!.dimmed).toEqual(["a0", "a1", "a2"]);
  });

  it("tracks frontier additions and removals", () => {
    const trace = buildTrace(auto("&+1,&+2", "&-1"), [tree()]);
    expect(trace.frames[1]!.frontier).toEqual(["a1", "a2"]);
    expect(trace.frames[2]!.frontier).toEqual(["a2"]);
  });

  it("uses grid cells for anonymous pointers and visits", () => {
    const trace = buildTrace(`${S}0 @=b0.0 b0.0 @=b0.1 b0.5`, [grid]);
    expect(trace.frames.map((frame) => frame.current)).toEqual([undefined, "b0.0", "b0.0", "b0.1"]);
    expect(trace.frames.at(-1)!.visited).toEqual(["b0.0"]);
  });

  it("relabels grid cells, tracks cell frontiers and named cell pointers", () => {
    const trace = buildTrace(`${S}0 @r:c=b0.0 &+b0.1 b0.1=2,b0.1 b0.0=1 b0.9=5,&+b4.4 @r:c=b0.1,&-b0.1`, [grid]);
    expect(trace.frames.map((frame) => frame.frontier.join(","))).toEqual(["", "", "b0.1", "b0.1", ""]);
    expect(trace.frames.at(-1)).toMatchObject({ current: "b0.1", pointers: { "r,c": "b0.1" }, labels: { "b0.1": "2" } });
    expect(trace.frames[3]!.visited).toEqual(["b0.1"]);
    expect(trace.frames.map((frame) => frame.labels["b0.0"])).not.toContain("1");
  });

  it("ignores refs into panes that were not built", () => {
    expect(buildTrace(auto("b0", "@p=b1"), [tree()])).toBe(EMPTY_TRACE);
  });

  it("marks truncation and caps frames", () => {
    expect(buildTrace(auto("0", "~"), [tree()]).truncated).toBe(true);
    const many = Array.from({ length: MAX_TRACE_FRAMES + 10 }, (_, i) => `@p=${i % 3}`);
    const trace = buildTrace(auto(...many), [tree()]);
    expect(trace.frames).toHaveLength(MAX_TRACE_FRAMES);
    expect(trace.truncated).toBe(true);
  });

  it("uses only the auto line when one is present, even after text on the same line", () => {
    const trace = buildTrace(`#graphy visit 2\ndone${auto("1")}`, [tree()]);
    expect(trace.frames.at(-1)!.visited).toEqual(["a1"]);
  });

  it("reads manual verbs with labels, ids and legacy refs", () => {
    const trace = buildTrace(["#graphy current 4", "#graphy visit a1 n2", "#graphy walk 7", "#graphy enqueue 2", "#graphy clear"].join("\n"), [tree()]);
    expect(trace.frames.map((frame) => [frame.current, frame.visited.join(",")])).toEqual([
      [undefined, ""],
      ["a0", ""],
      ["a0", "a1"],
      ["a0", "a1,a2"],
      ["a2", "a1,a2"],
      ["a2", "a1,a2"],
      [undefined, ""],
    ]);
    expect(trace.frames[5]!.frontier).toEqual(["a1"]);
    expect(trace.frames[6]!.frontier).toEqual([]);
  });

  it("resolves manual cell refs to the first grid pane", () => {
    const trace = buildTrace("#graphy visit 0,1", [tree(), grid]);
    expect(trace.frames.at(-1)!.visited).toEqual(["b0.1"]);
  });

  it("still reads manual lines when user output contains the sentinel", () => {
    expect(buildTrace(`x${S}y\n#graphy visit 2`, [tree()]).frames.at(-1)!.visited).toEqual(["a1"]);
  });

  it("reads manual cell refs written as r, c or r.c and with a grid id", () => {
    const second: Pane = { ...grid, id: "c" };
    for (const text of ["#graphy visit 0, 1", "#graphy visit 0 , 1", "#graphy visit 0.1", "#graphy visit b0,1", "#graphy visit b0.1"]) {
      expect(buildTrace(text, [tree(), grid, second]).frames.at(-1)!.visited).toEqual(["b0.1"]);
    }
    expect(buildTrace("#graphy visit c0, 1 c0.0", [tree(), grid, second]).frames.at(-1)!.visited).toEqual(["c0.1", "c0.0"]);
  });

  it("keeps every manual ref on a long line", () => {
    const trace = buildTrace(`#graphy current ${Array.from({ length: 150 }, (_, i) => (i % 2 ? "4" : "2")).join(" ")}`, [tree()]);
    expect(trace.frames).toHaveLength(151);
  });

  it("needs the # before graphy", () => {
    expect(buildTrace("graphy walk 2\nGraphy visit 4", [tree()])).toBe(EMPTY_TRACE);
  });

  it("prefers a node whose label matches over an id-like guess", () => {
    const strings: Pane = {
      id: "a",
      title: "head",
      model: {
        kind: "linked-list",
        directed: true,
        nodes: [
          { id: "a0", label: "a1", role: "root" },
          { id: "a1", label: "n2", role: "normal" },
          { id: "a2", label: "b2", role: "normal" },
        ],
        edges: [],
        ranks: [],
        links: { a0: { next: "a1" }, a1: { next: "a2" }, a2: {} },
      },
    };
    expect(buildTrace("#graphy walk a1 n2 a2", [strings]).frames.map((frame) => frame.current)).toEqual([undefined, "a0", "a1", "a2"]);
  });
});

describe("graph traces", () => {
  it("resolves node labels to graph ids for pointers, visits and frontiers", () => {
    const trace = buildTrace(auto("@course=$0,&+$1", "$0,@nxt=$1", "&-$1,@nxt=$9,$9"), [graph]);
    expect(trace.frames.map((frame) => [frame.current, frame.frontier.join(","), frame.visited.join(",")])).toEqual([
      [undefined, "", ""],
      ["b0", "b1", ""],
      ["b1", "b1", "b0"],
      ["b1", "", "b0"],
    ]);
    expect(trace.frames.at(-1)!.pointers).toEqual({ course: "b0", nxt: "b1" });
  });

  it("resolves manual references to graph nodes by label or id", () => {
    const trace = buildTrace("#graphy walk 1 b2", [graph]);
    expect(trace.frames.at(-1)).toMatchObject({ current: "b2", visited: ["b1", "b2"] });
  });

  it("keeps per-node values and remembers which one changed last", () => {
    const trace = buildTrace(auto("%indeg:$0=0,%indeg:$1=1", "%dist:$1=4", "%indeg:$1=0", "%indeg:$1="), [graph]);
    const [, first, second, third, fourth] = trace.frames;
    expect(first).toMatchObject({ note: "indeg", notes: { indeg: { b0: "0", b1: "1" } } });
    expect(second).toMatchObject({ note: "dist", notes: { indeg: { b0: "0", b1: "1" }, dist: { b1: "4" } } });
    expect(third!.notes.indeg).toEqual({ b0: "0", b1: "0" });
    expect(first!.notes.indeg).toEqual({ b0: "0", b1: "1" });
    expect(fourth!.notes.indeg).toEqual({ b0: "0" });
  });
});

describe("unvisit and current-cell removal", () => {
  it("parses unvisit ops for nodes, cells and graph labels", () => {
    expect(parseAutoLine(auto("-0,-b1.2,-$x,-"))).toEqual([[{ t: "unvisit", ref: "a0" }, { t: "unvisit", ref: "b1.2" }, { t: "unvisit", ref: "$x" }]]);
  });

  it("clears visited nodes and cells on unvisit", () => {
    const trace = buildTrace(auto("0,1", "-0", "-0", "b0.0", "-b0.0"), [tree(), grid]);
    expect(trace.frames.map((frame) => frame.visited)).toEqual([[], ["a0", "a1"], ["a1"], ["a1", "b0.0"], ["a1"]]);
  });

  it("drops the current cell when the pointer on it is removed", () => {
    const trace = buildTrace(auto("@r:c=b0.0", "@r:c=-"), [grid]);
    expect(trace.frames[1]!.current).toBe("b0.0");
    expect(trace.frames[2]!.current).toBeUndefined();
  });

  it("keeps the current node while another pointer still points at it", () => {
    const trace = buildTrace(auto("@prev=1,@curr=1", "@curr=-"), [list()]);
    expect(trace.frames.at(-1)).toMatchObject({ current: "a1", pointers: { prev: "a1" } });
  });
});

describe("tracer argument binding", () => {
  const lists = (...rows: Array<[string, string, number[]]>): Pane[] =>
    rows.map(([id, title, values]) => ({ id, title, model: parseLinkedLists([values], { title }, id) }));

  it("parses argument declarations with and without labels", () => {
    expect(parseAutoLine(auto(":l=headA=4|1|8,:tb=root", "0"))[0]).toEqual([
      { t: "arg", kind: "list", pane: "a", name: "headA", labels: ["4", "1", "8"] },
      { t: "arg", kind: "tree", pane: "b", name: "root", labels: null },
    ]);
  });

  it("maps arguments onto the panes whose labels they match", () => {
    const panes = lists(["b", "listA", [4, 1, 8, 4, 5]], ["c", "listB", [5, 6, 1, 8, 4, 5]]);
    const trace = buildTrace(auto(":l=headA=4|1|8|4|5,:lb=headB=5|6|1", "@headB=b0,@headA=0", "@headB=b2", "@headB=2", "^2"), panes);
    expect(trace.frames[1]).toMatchObject({ current: "b0", pointers: { headA: "b0", headB: "c0" } });
    expect(trace.frames[2]!.pointers.headB).toBe("c2");
    const last = trace.frames.at(-1)!;
    expect(last.current).toBe("b2");
    expect(last.dimmed).not.toContain("b2");
  });

  it("offsets a node passed from the middle of the testcase list", () => {
    const trace = buildTrace(auto(":l=node=5|1|9", "@node=0", "0=1,0>2,!1"), lists(["a", "head", [4, 5, 1, 9]]));
    const last = trace.frames.at(-1)!;
    expect(last.pointers.node).toBe("a1");
    expect(last.labels.a1).toBe("1");
    expect(last.topology.links.a1).toEqual({ next: "a3" });
    expect([...last.topology.deleted]).toEqual(["a2"]);
  });

  it("prefers a pane with the same name and keeps positions without declarations", () => {
    const panes = lists(["a", "list1", [1, 2]], ["b", "list2", [1, 2]]);
    expect(buildTrace(auto(":l=list2=1|2,:lb=list1=1|2", "@list2=0"), panes).frames.at(-1)!.pointers.list2).toBe("b0");
    expect(buildTrace(auto("@list2=b0"), panes).frames.at(-1)!.pointers.list2).toBe("b0");
  });
  it("drops refs for declared arguments that did not bind", () => {
    const panes = lists(["a", "l1", [1, 2]], ["b", "l2", [3, 4]]);
    const last = buildTrace(auto(":l=l1=9|9,:lb=l2=1|2", "@x=0", "@y=b0"), panes).frames.at(-1)!;
    expect(last.pointers).toEqual({ y: "a0" });
  });
});

describe("subtree revival", () => {
  it("revives the whole subtree a link reattaches", () => {
    const trace = buildTrace(auto("+tz0=4", "+tz1=2,z1<z0", "!z0,!z1", "+tz2=1,z2<z1"), [tree()]);
    expect([...trace.frames.at(-1)!.topology.deleted]).toEqual([]);
  });

  it("replays a builder that allocates every node without any input pane", () => {
    const trace = buildTrace(auto("+tz0=3", "+tz1=9,z0<z1", "^z0"), []);
    const last = trace.frames.at(-1)!;
    expect(trace.frames).toHaveLength(4);
    expect(last.topology.links.z0).toEqual({ left: "z1" });
    expect(last).toMatchObject({ current: "z0", dimmed: [] });
  });

  it("revives the returned subtree and ignores unknown result refs", () => {
    const revived = buildTrace(auto("+tz0=4", "+tz1=2,z0<z1", "!z0,!z1", "^z0"), [tree()]).frames.at(-1)!;
    expect([...revived.topology.deleted]).toEqual([]);
    expect(revived.dimmed).toEqual(["a0", "a1", "a2"]);
    expect(buildTrace(auto("@root=0", "^b5"), [tree()]).frames.at(-1)!.dimmed).toEqual([]);
  });
});
