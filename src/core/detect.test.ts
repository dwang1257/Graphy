import { describe, expect, it } from "vitest";

import { detectRole, structureKindOf } from "./detect.js";

describe("detectRole", () => {
  it("treats equal-width nested rows as a matrix from shape only when wider than two columns", () => {
    expect(detectRole(undefined, [[1, 1, 0], [0, 1, 1]])).toEqual({ kind: "matrix" });
    expect(detectRole(undefined, [[2, 4], [1, 3], [2, 4], [1, 3]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "intervals", type: "List[List[int]]" }, [[1, 3], [2, 6], [8, 10]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "points", type: "integer[][]" }, [[1, 3], [-2, 2]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "queries", type: "list<list<string>>" }, [["a", "c"], ["b", "a"]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "grid", type: "List[List[int]]" }, [[1, 0], [0, 1]])).toEqual({ kind: "matrix" });
  });

  it("does not turn equal-length string lists into letter grids", () => {
    expect(detectRole({ name: "strs", type: "List[str]" }, ["eat", "tea", "tan"])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "wordList", type: "list<string>" }, ["hot", "dot", "dog"])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "deadends", type: "string[]" }, ["0201", "0101"])).toEqual({ kind: "ignore" });
    expect(detectRole(undefined, ["AACCGGTA", "AACCGCTA"])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "grid", type: "List[str]" }, [" /", "/ "])).toEqual({ kind: "matrix" });
    expect(detectRole({ name: "board", type: "List[str]" }, ["abc", "de"])).toEqual({ kind: "ignore" });
  });

  it("draws random pointer lists only for Node params whose code has a random link", () => {
    const value = [[7, null], [13, 0], [11, 4], [10, 2], [1, 0]];
    expect(detectRole({ name: "head", type: "'Optional[Node]'", random: true }, value)).toEqual({ kind: "random-list" });
    expect(detectRole({ name: "head", type: "_Node", random: true }, [[1, 1], [2, 1]])).toEqual({ kind: "random-list" });
    expect(detectRole({ name: "head", type: "", random: true }, value)).toEqual({ kind: "random-list" });
    expect(detectRole({ name: "head", type: "Node", random: true }, [])).toEqual({ kind: "random-list" });
    expect(detectRole({ name: "head", type: "'Optional[Node]'" }, value)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "quadTree1", type: "'Node'" }, [[0, 1], [1, 1], [1, 1], [1, 0], [1, 0]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "head", type: "Node", random: true }, [[7, 5], [13, 0]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "people", type: "List[List[int]]", random: true }, [[7, 0], [4, 1]])).toEqual({ kind: "ignore" });
  });

  it("draws Node values as graphs only when they are 1-indexed adjacency lists", () => {
    expect(detectRole({ name: "node", type: "Optional['Node']" }, [])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "node", type: "Node" }, [[]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "node", type: "Node" }, [[2, 3], [1], [1]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "node", type: "_Node" }, [[2, 4], [1, 3], [2, 4], [1, 3]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "node", type: "_Node | null" }, [])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "head", type: "Optional['Node']" }, [[7, null], [13, 0], [11, 4]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "quadTree1", type: "'Node'" }, [[0, 1], [1, 1], [1, 1], [1, 0], [1, 0]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "quadTree1", type: "'Node'" }, [[1, 1]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "quadTree2", type: "'Node'" }, [[0, 1], [1, 1], null, null, [1, 0]])).toEqual({ kind: "ignore" });
  });

  it("falls back to name rules for Node values that are not adjacency lists", () => {
    expect(detectRole({ name: "root", type: "'Optional[Node]'" }, [1, 2, 3, 4, 5, null, 7])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "root", type: "_Node | null" }, [1, 2, 3, 4, 5, 6, 7])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "root", type: "'Node'" }, [4, 2, 5, 1, 3])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "root", type: "'Node'" }, [])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "head", type: "'Optional[Node]'" }, [1, 2, 3, 4, 5, 6, null, null, null, 7, 8, 9, 10, null, null, 11, 12])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "root", type: "'Optional[Node]'" }, [[1, null], null, [4, 3], [7, 0]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "root", type: "'Optional[Node]'" }, [[1, 6], [2, 5], [3, 4], [4, 3], [5, 2], [6, 1], [7, 0]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "nodes", type: "'Node'" }, [1, null, 2])).toEqual({ kind: "ignore" });
  });

  it("ignores opaque inputs and nested TreeNode lists", () => {
    expect(detectRole({ name: "arguments", type: "opaque" }, [[2], [1, 1], [2, 2], [1]])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "trees", type: "List[TreeNode]" }, [[2, 1], [3, 2, 5], [5, 4]])).toEqual({ kind: "ignore" });
  });

  it("maps the isConnected parameter name to a graph", () => {
    expect(
      detectRole(
        { name: "isConnected", type: "number[][]" },
        [[1, 1, 0], [1, 1, 0], [0, 0, 1]],
      ),
    ).toEqual({ kind: "graph" });
  });

  it("detects graphs from edge and adjacency parameter names, Node types and uneven adjacency lists", () => {
    expect(detectRole({ name: "prerequisites", type: "List[List[int]]" }, [[1, 0]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "rooms", type: "List[List[int]]" }, [[1, 3], [3, 0, 1], [2], [0]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "node", type: "Optional['Node']" }, [[2, 4], [1, 3], [2, 4], [1, 3]])).toEqual({ kind: "graph" });
    expect(detectRole(undefined, [[1, 2], [3], [3], []])).toEqual({ kind: "graph" });
  });

  it("draws numbered and named edge lists as graphs", () => {
    const edges = [[0, 1], [0, 2], [0, 3]];
    expect(detectRole({ name: "edgeList", type: "integer[][]" }, [[0, 1, 2], [1, 2, 4]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "edges1", type: "integer[][]" }, edges)).toEqual({ kind: "graph" });
    expect(detectRole({ name: "edges2", type: "integer[][]" }, edges)).toEqual({ kind: "graph" });
    expect(detectRole({ name: "meetings", type: "integer[][]" }, [[1, 2, 5], [2, 3, 8], [1, 5, 10]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "richer", type: "integer[][]" }, [[1, 0], [2, 1], [3, 1]])).toEqual({ kind: "graph" });
  });

  it("does not draw 3-wide trip, booking or query rows as grids", () => {
    const rows = [[2, 1, 5], [3, 3, 7]];
    expect(detectRole({ name: "trips", type: "integer[][]" }, rows)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "bookings", type: "integer[][]" }, rows)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "queries", type: "integer[][]" }, rows)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "nums", type: "integer[][]" }, rows)).toEqual({ kind: "matrix" });
  });

  it("keeps grids that only share a graph parameter name", () => {
    expect(detectRole({ name: "rooms", type: "List[List[int]]" }, [[2147483647, -1, 0], [0, -1, 2147483647]])).toEqual({ kind: "matrix" });
    expect(detectRole({ name: "edges", type: "List[List[int]]" }, [[1, 2, 3, 4]])).toEqual({ kind: "matrix" });
    expect(detectRole(undefined, [[2], [3, 4], [6, 5, 7]])).toEqual({ kind: "ignore" });
  });

  it("detects a sparse binary tree with nulls from shape", () => {
    expect(detectRole(undefined, [4, 2, null, 3, 1])).toEqual({
      kind: "binary-tree",
    });
  });

  it("ignores typed plain value arrays so Two Sum nums stay non-visual", () => {
    expect(
      detectRole({ name: "nums", type: "vector<int>" }, [2, 7, 11, 15]),
    ).toEqual({ kind: "ignore" });
    expect(
      detectRole({ name: "nums", type: "number[]" }, [2, 7, 11, 15]),
    ).toEqual({ kind: "ignore" });
  });

  it("treats LeetCode metadata scalar types as non-visual regardless of shape", () => {
    expect(detectRole({ name: "val", type: "integer" }, [1, null, 2])).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "ch", type: "character" }, ["ab", "cd"])).toEqual({ kind: "ignore" });
  });

  it("does not let a structure parameter name override a scalar type", () => {
    expect(detectRole({ name: "target", type: "integer" }, 9)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "target", type: "TreeNode" }, [3, 5, 1])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "n", type: "integer" }, 4)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "pos", type: "integer" }, 1)).toEqual({ kind: "cycle-pos" });
  });

  it("keeps LeetCode metadata structure types visual", () => {
    expect(detectRole({ name: "root", type: "TreeNode" }, [1, null, 2])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "grid", type: "character[][]" }, [["1", "0"], ["0", "1"]])).toEqual({ kind: "matrix" });
  });

  it("ignores scalar values for node-typed and node-named parameters", () => {
    expect(detectRole({ name: "p", type: "TreeNode" }, 5)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "q", type: "TreeNode" }, null)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "head", type: "ListNode" }, 3)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "p", type: "" }, 5)).toEqual({ kind: "ignore" });
    expect(detectRole({ name: "p", type: "" }, [1, 2])).toEqual({ kind: "binary-tree" });
  });

  it("maps roles to structure kinds only for structure roles", () => {
    expect(structureKindOf({ kind: "matrix" })).toBe("matrix");
    expect(structureKindOf({ kind: "cycle-pos" })).toBeUndefined();
    expect(structureKindOf({ kind: "ignore" })).toBeUndefined();
  });
});
