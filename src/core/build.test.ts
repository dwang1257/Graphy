import { describe, expect, it } from "vitest";

import { buildPanes, detectKinds } from "./build.js";
import { parseSignature, type Signature } from "./signature.js";
import { PANE_IDS } from "./types.js";

function sig(method: string, params: Array<[string, string]>): Signature {
  return { method, params: params.map(([name, type]) => ({ name, type })) };
}

const SAME_TREE = sig("isSameTree", [["p", "TreeNode"], ["q", "TreeNode"]]);
const MERGE_LISTS = sig("mergeTwoLists", [["list1", "ListNode"], ["list2", "ListNode"]]);
const LCA = sig("lowestCommonAncestor", [["root", "TreeNode"], ["p", "TreeNode"], ["q", "TreeNode"]]);
const BUILD_TREE = sig("buildTree", [["preorder", "integer[]"], ["inorder", "integer[]"]]);
const MERGE_K = sig("mergeKLists", [["lists", "ListNode[]"]]);
const CYCLE = sig("hasCycle", [["head", "ListNode"], ["pos", "integer"]]);

describe("buildPanes", () => {
  it("draws both Same Tree roots as panes a and b", () => {
    const result = buildPanes("[1,2,3]\n[1,2,null,3]", SAME_TREE);

    expect(result.failures).toEqual([]);
    expect(result.detected).toEqual(["binary-tree", "binary-tree"]);
    expect(result.panes.map((pane) => [pane.id, pane.title, pane.model.kind])).toEqual([
      ["a", "p", "binary-tree"],
      ["b", "q", "binary-tree"],
    ]);
    expect(result.panes[1]?.model.nodes.map((node) => node.id)).toEqual(["b0", "b1", "b3"]);
  });

  it("keeps Merge Two Lists as two separate list panes", () => {
    const result = buildPanes("[1,2,4]\n[1,3,4]", MERGE_LISTS);

    expect(result.panes.map((pane) => pane.id)).toEqual(["a", "b"]);
    expect(result.panes[0]?.model.listGroups).toEqual([["a0", "a1", "a2"]]);
    expect(result.panes[1]?.model.listGroups).toEqual([["b0", "b1", "b2"]]);
    expect(result.panes[1]?.model.links).toEqual({ b0: { next: "b1" }, b1: { next: "b2" }, b2: {} });
  });

  it("draws only the LCA root and never empty panes for scalar node params", () => {
    const result = buildPanes("[3,5,1,6,2,0,8,null,null,7,4]\n5\n1", LCA);

    expect(result.failures).toEqual([]);
    expect(result.detected).toEqual(["binary-tree", undefined, undefined]);
    expect(result.panes.map((pane) => pane.id)).toEqual(["a"]);
  });

  it("asks for a structure when Build Tree arrays are not detected", () => {
    const result = buildPanes("[3,9,20,15,7]\n[9,3,15,20,7]", BUILD_TREE);

    expect(result.panes).toEqual([]);
    expect(result.detected).toEqual([undefined, undefined]);
    expect(result.failures).toEqual([{ paramName: "input", reason: "Choose a data structure from the dropdown." }]);
  });

  it("applies the global override to array values only", () => {
    const result = buildPanes("[4,2,6]\n1\n[1,2]", null, { override: "binary-tree" });

    expect(result.failures).toEqual([]);
    expect(result.detected).toEqual([undefined, undefined, undefined]);
    expect(result.panes.map((pane) => [pane.id, pane.model.kind])).toEqual([
      ["a", "binary-tree"],
      ["c", "binary-tree"],
    ]);
  });

  it("lets per-param kinds beat the override, with none skipping the param", () => {
    const result = buildPanes("[1,2,3]\n[4,5]\n[[1,0,1],[0,1,0]]", null, {
      override: "binary-tree",
      kinds: ["none", "linked-list", "matrix"],
    });

    expect(result.panes.map((pane) => [pane.id, pane.model.kind])).toEqual([
      ["b", "linked-list"],
      ["c", "matrix"],
    ]);
  });

  it("lets an explicit kind skip a detected structure or draw an undetected array", () => {
    const skipped = buildPanes("[1,2,3]\n[1,3,4]", MERGE_LISTS, { kinds: [undefined, "none"] });
    expect(skipped.panes.map((pane) => pane.id)).toEqual(["a"]);
    expect(skipped.detected).toEqual(["linked-list", "linked-list"]);

    const drawn = buildPanes("[3,9,20,15,7]\n[9,3,15,20,7]", BUILD_TREE, { kinds: [undefined, "binary-tree"] });
    expect(drawn.panes.map((pane) => [pane.id, pane.title])).toEqual([["b", "inorder"]]);
  });

  it("reports an explicit kind on a scalar value instead of drawing an empty pane", () => {
    const result = buildPanes("5", null, { kinds: ["binary-tree"] });

    expect(result.panes).toEqual([]);
    expect(result.failures).toEqual([{ paramName: "arg 1", reason: "arg 1 is not a valid binary tree." }]);
  });

  it("never draws nested values as trees and draws them as lists under a list override", () => {
    const grid = buildPanes("[[1,0],[0,1]]", sig("numIslands", [["grid", "List[List[int]]"]]), { override: "binary-tree" });
    expect(grid.panes).toEqual([]);
    expect(grid.failures).toEqual([{ paramName: "grid", reason: "grid is not a valid binary tree." }]);

    const explicit = buildPanes("[[1,0],[0,1]]", null, { kinds: ["binary-tree"] });
    expect(explicit.failures).toEqual([{ paramName: "arg 1", reason: "arg 1 is not a valid binary tree." }]);

    const lists = buildPanes("[[1,4],[2,3]]", MERGE_K, { override: "linked-list" });
    expect(lists.panes[0]?.model.listGroups).toEqual([["a0", "a1"], ["a2", "a3"]]);

    const split = buildPanes("[[1,0],[0,1]]", null, { override: "linked-list" });
    expect(split.panes.map((pane) => pane.model.kind)).toEqual(["linked-list"]);
    expect(split.panes[0]?.model.listGroups).toEqual([["a0", "a1"], ["a2", "a3"]]);
  });

  it("draws an explicit kind on a null value as an empty pane", () => {
    const result = buildPanes("null\n[1]", null, { kinds: ["linked-list", "linked-list"] });

    expect(result.panes.map((pane) => [pane.id, pane.model.nodes.length])).toEqual([["a", 0], ["b", 1]]);
  });

  it("draws a ListNode[] parameter as one pane with running ids", () => {
    const result = buildPanes("[[1,4,5],[1,3,4],[2,6],[7]]", MERGE_K);

    expect(result.panes).toHaveLength(1);
    expect(result.panes[0]?.model.listGroups).toEqual([
      ["a0", "a1", "a2"],
      ["a3", "a4", "a5"],
      ["a6", "a7"],
      ["a8"],
    ]);
  });

  it("applies the cycle position to the first flat list pane only", () => {
    const result = buildPanes("[3,2,0,-4]\n1", CYCLE);

    expect(result.panes.map((pane) => pane.id)).toEqual(["a"]);
    expect(result.panes[0]?.model.links?.a3).toEqual({ next: "a1" });
  });

  it("reads a trailing integer after a list as the cycle position when the signature lacks pos", () => {
    const result = buildPanes("[3,2,0,-4]\n1", sig("hasCycle", [["head", "ListNode"]]));

    expect(result.panes.map((pane) => pane.id)).toEqual(["a"]);
    expect(result.panes[0]?.model.links?.a3).toEqual({ next: "a1" });
  });

  it("aligns pane letters with value positions", () => {
    const result = buildPanes("7\n[1,null,2]\n\"x\"\n[1,null,3]", null);

    expect(result.panes.map((pane) => [pane.id, pane.title])).toEqual([
      ["b", "arg 2"],
      ["d", "arg 4"],
    ]);
    expect(result.detected).toEqual([undefined, "binary-tree", undefined, "binary-tree"]);
  });

  it("limits nodes per pane and still draws the panes within the limit", () => {
    const big = `[${Array.from({ length: 101 }, (_, i) => i).join(",")}]`;
    const result = buildPanes(`[1,2]\n${big}`, MERGE_LISTS);

    expect(result.panes.map((pane) => pane.id)).toEqual(["a"]);
    expect(result.failures).toEqual([{ paramName: "list2", reason: "list2 has 101 nodes. Graphy draws up to 100 nodes." }]);
  });

  it("draws two trees that each fit the node limit", () => {
    const tree = `[${Array.from({ length: 60 }, (_, i) => i).join(",")}]`;
    const result = buildPanes(`${tree}\n${tree}`, sig("mergeTrees", [["root1", "TreeNode"], ["root2", "TreeNode"]]));

    expect(result.failures).toEqual([]);
    expect(result.panes).toHaveLength(2);
  });

  it("refuses a huge node count before building the graph", () => {
    const course = sig("canFinish", [["numCourses", "int"], ["prerequisites", "List[List[int]]"]]);

    expect(buildPanes("200000000\n[]", course).failures).toEqual([
      { paramName: "prerequisites", reason: "prerequisites has 200000000 nodes. Graphy draws up to 100 nodes." },
    ]);
  });

  it("rejects more values than there are panes", () => {
    const values = Array.from({ length: PANE_IDS.length + 1 }, () => "[1]").join("\n");

    expect(buildPanes(values, null).failures).toEqual([
      { paramName: "input", reason: `Input has too many values. Maximum is ${PANE_IDS.length}.` },
    ]);
  });

  it("gives grids their own cell limit", () => {
    const grid = (rows: number, cols: number) => JSON.stringify(Array.from({ length: rows }, () => Array.from({ length: cols }, () => 1)));
    const islands = sig("maxAreaOfIsland", [["grid", "List[List[int]]"]]);

    expect(buildPanes(grid(8, 13), islands).panes.map((pane) => pane.model.kind)).toEqual(["matrix"]);
    expect(buildPanes(grid(50, 50), islands).failures).toEqual([]);
    expect(buildPanes(grid(51, 50), islands).failures).toEqual([
      { paramName: "grid", reason: "grid has 2550 cells. Graphy draws up to 2500 cells." },
    ]);
  });

  it("refuses graphs too dense to draw", () => {
    const delay = sig("networkDelayTime", [["times", "List[List[int]]"], ["n", "int"], ["k", "int"]]);
    const edges = (count: number) => JSON.stringify(Array.from({ length: count }, (_, i) => [1 + (i % 100), 1 + ((i * 7 + 1) % 100), 1]));

    expect(buildPanes(`${edges(225)}\n100\n1`, delay).panes).toHaveLength(1);
    const dense = buildPanes(`${edges(226)}\n100\n1`, delay);
    expect(dense.panes).toEqual([]);
    expect(dense.failures).toEqual([
      { paramName: "times", reason: "times has 226 edges, too dense to draw. Graphy draws up to 225 edges." },
    ]);
  });

  it("draws a sparse 100x100 adjacency matrix", () => {
    const matrix = Array.from({ length: 100 }, (_, i) => Array.from({ length: 100 }, (_, j) => (i === j || Math.abs(i - j) === 1 ? 1 : 0)));
    const result = buildPanes(JSON.stringify(matrix), sig("findCircleNum", [["isConnected", "List[List[int]]"]]));

    expect(result.failures).toEqual([]);
    expect(result.panes[0]?.model.kind).toBe("graph");
  });

  it("keeps the digits of integers beyond double precision in labels", () => {
    const result = buildPanes("[9007199254740993,2,3]", sig("invertTree", [["root", "TreeNode"]]));

    expect(result.panes[0]?.model.nodes[0]?.label).toBe("9007199254740993");
  });

  it("explains why nothing was drawn", () => {
    const course = sig("canFinish", [["numCourses", "int"], ["prerequisites", "List[List[int]]"]]);
    expect(buildPanes("4", course).failures).toEqual([{ paramName: "input", reason: "prerequisites is empty." }]);

    const invert = sig("invertTree", [["root", "TreeNode"]]);
    expect(buildPanes("hello world", invert).failures).toEqual([{ paramName: "input", reason: "root is not a valid binary tree." }]);

    const parens = sig("isValid", [["s", "str"]]);
    expect(buildPanes('"()"', parens).failures).toEqual([
      { paramName: "input", reason: "This input has no tree, list, grid or graph to draw." },
    ]);
  });

  it("surfaces scanner syntax failures instead of treating malformed input as a scalar", () => {
    const result = buildPanes("[1, 2", null, { override: "binary-tree" });

    expect(result.panes).toEqual([]);
    expect(result.failures[0]?.reason).toContain("Unclosed delimiter");
  });

  it("surfaces malformed structured values as input failures", () => {
    const result = buildPanes("[1, nope]", null, { override: "binary-tree" });

    expect(result.panes).toEqual([]);
    expect(result.failures[0]?.reason).toBe("Invalid structured value.");
  });

  it("rejects non-null unreachable binary-tree values", () => {
    const result = buildPanes("[1, null, null, 2]", null, { override: "binary-tree" });

    expect(result.panes).toEqual([]);
    expect(result.failures[0]).toEqual({ paramName: "arg 1", reason: "Binary-tree input contains an unreachable value." });
  });

  it("accepts trailing null slots in a binary tree", () => {
    const result = buildPanes("[1, 2, null, null, null]", null, { override: "binary-tree" });

    expect(result.failures).toEqual([]);
    expect(result.panes[0]?.model.nodes.map((node) => node.id)).toEqual(["a0", "a1"]);
  });

  it("renders a pane for a valid empty structure", () => {
    const result = buildPanes("[]", null, { override: "binary-tree" });

    expect(result.failures).toEqual([]);
    expect(result.panes).toHaveLength(1);
    expect(result.panes[0]?.model.nodes).toEqual([]);
  });

  it("draws nothing for opaque design, database and shell inputs", () => {
    const nothing = [{ paramName: "input", reason: "This problem has no tree, list, grid or graph to draw." }];
    const design = sig("", [["operations", "opaque"], ["arguments", "opaque"]]);
    expect(buildPanes("[\"LRUCache\",\"put\",\"get\"]\n[[2],[1,1],[1]]", design, { override: "graph" })).toEqual({ panes: [], failures: nothing, detected: [] });
    expect(buildPanes("{\"headers\":{\"Person\":[\"personId\"]},\"rows\":{\"Person\":[[1]]}}", sig("", [["input", "opaque"]])).failures).toEqual(nothing);
  });

  it("returns a clean empty result for zero testcases", () => {
    expect(buildPanes("", null)).toEqual({ panes: [], failures: [], detected: [] });
  });

  it("uses matrix indices unless disabled", () => {
    expect(buildPanes("[[1,0,1],[0,1,0]]", null).panes[0]?.model.matrix?.showIndices).toBe(true);
    expect(buildPanes("[[1,0,1],[0,1,0]]", null, { showIndices: false }).panes[0]?.model.matrix?.showIndices).toBe(false);
  });
});

describe("detectKinds", () => {
  it("detects each raw value leniently against the signature", () => {
    expect(detectKinds(["[3,5,1]", "5", "1"], LCA)).toEqual(["binary-tree", undefined, undefined]);
    expect(detectKinds(["[1,null,2]", "[[1,0,1],[0,1,0]]", "[1,2]"], null)).toEqual(["binary-tree", "matrix", undefined]);
  });

  it("detects nothing for blank or unfinished values, matching the null that gets built", () => {
    expect(detectKinds(["", "[1,2"], MERGE_LISTS)).toEqual([undefined, undefined]);
    expect(detectKinds([""], null)).toEqual([undefined]);
  });
});

describe("graph panes", () => {
  it("draws Course Schedule as a graph over every course", () => {
    const result = buildPanes("4\n[[1,0],[2,0]]", sig("canFinish", [["numCourses", "int"], ["prerequisites", "List[List[int]]"]]));

    expect(result.failures).toEqual([]);
    expect(result.detected).toEqual([undefined, "directed-graph"]);
    expect(result.panes.map((pane) => [pane.id, pane.model.kind, pane.model.nodes.length, pane.model.edges.length])).toEqual([["b", "graph", 4, 2]]);
  });

  it("keeps a grid that shares a graph parameter name", () => {
    const result = buildPanes("[[2147483647,-1,0],[0,-1,2147483647]]", sig("wallsAndGates", [["rooms", "List[List[int]]"]]));

    expect(result.panes.map((pane) => pane.model.kind)).toEqual(["matrix"]);
  });

  it("lets a nested array be drawn as a graph by choice", () => {
    const result = buildPanes("[[0,1],[1,2]]", null, { kinds: ["graph"] });

    expect(result.panes[0]?.model.edges.map((edge) => `${edge.from}-${edge.to}`)).toEqual(["a0-a1", "a1-a2"]);
  });

  it("lets directed and undirected graph choices override auto-detected directedness", () => {
    const dag = sig("findSmallestSetOfVertices", [["n", "int"], ["edges", "List[List[int]]"]]);
    const auto = buildPanes("5\n[[1,2],[0,3],[1,4],[2,3],[1,3]]", dag);
    expect(auto.detected).toEqual([undefined, "undirected-graph"]);
    expect(auto.panes[0]?.model.directed).toBe(false);

    const directed = buildPanes("5\n[[1,2],[0,3],[1,4],[2,3],[1,3]]", dag, { override: "directed-graph" });
    expect(directed.panes[0]?.model.directed).toBe(true);
    expect(directed.panes[0]?.model.edges.every((edge) => !edge.undirected)).toBe(true);

    const custom = buildPanes("[[1,2],[0,3],[1,4],[2,3],[1,3]]", null, { kinds: ["directed-graph"] });
    expect(custom.panes[0]?.model.directed).toBe(true);
    expect(custom.panes[0]?.model.edges.map((edge) => `${edge.from}>${edge.to}`)).toEqual(["a1>a2", "a0>a3", "a1>a4", "a2>a3", "a1>a3"]);

    const course = sig("canFinish", [["numCourses", "int"], ["prerequisites", "List[List[int]]"]]);
    const undirected = buildPanes("4\n[[1,0],[2,0]]", course, { override: "undirected-graph" });
    expect(undirected.panes[0]?.model.directed).toBe(false);
    expect(undirected.panes[0]?.model.edges.every((edge) => edge.undirected === true)).toBe(true);

    expect(detectKinds(["5", "[[1,2],[0,3]]"], dag)).toEqual([undefined, "undirected-graph"]);
    expect(detectKinds(["4", "[[1,0],[2,0]]"], course)).toEqual([undefined, "directed-graph"]);
  });
});

describe("random pointer list panes", () => {
  const COPY = parseSignature("class Node:\n    def __init__(self, x: int, next: 'Node' = None, random: 'Node' = None):\n        self.random = random\n\nclass Solution:\n    def copyRandomList(self, head: 'Optional[Node]') -> 'Optional[Node]':\n        ", "python3");

  it("draws Copy List with Random Pointer as one list with random links", () => {
    const result = buildPanes("[[7,null],[13,0],[11,4],[10,2],[1,0]]", COPY);

    expect(result.failures).toEqual([]);
    expect(result.detected).toEqual(["random-list"]);
    expect(result.panes[0]?.model.links).toEqual({
      a0: { next: "a1" },
      a1: { next: "a2", random: "a0" },
      a2: { next: "a3", random: "a4" },
      a3: { next: "a4", random: "a2" },
      a4: { random: "a0" },
    });
    expect(detectKinds(["[[1,1],[2,1]]"], COPY)).toEqual(["random-list"]);
  });

  it("draws an empty list and rejects a random list choice on other values", () => {
    expect(buildPanes("[]", COPY).panes.map((pane) => pane.model.kind)).toEqual(["random-list"]);
    expect(buildPanes("[1,2,3]", null, { kinds: ["random-list"] }).failures).toEqual([
      { paramName: "arg 1", reason: "arg 1 is not a valid random pointer list." },
    ]);
  });

  it("counts pairs against the node limit", () => {
    const pairs = JSON.stringify(Array.from({ length: 101 }, (_, i) => [i, null]));
    expect(buildPanes(pairs, COPY).failures[0]?.reason).toMatch(/101 nodes/);
  });
});
