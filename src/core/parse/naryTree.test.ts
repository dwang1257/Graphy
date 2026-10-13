import { describe, expect, it } from "vitest";

import { buildPanes } from "../build.js";
import { detectRole } from "../detect.js";
import { parseSignature } from "../signature.js";
import { isNaryTree, parseNaryTree } from "./naryTree.js";

describe("parseNaryTree", () => {
  it("numbers nodes in level order and keeps each child group in order", () => {
    const model = parseNaryTree([1, null, 3, 2, 4, null, 5, 6], "root", "a");

    expect(model).toMatchObject({ kind: "nary-tree", title: "root", directed: true, edges: [], ranks: [] });
    expect(model.nodes.map((node) => `${node.id}:${node.label}:${node.role}`)).toEqual([
      "a0:1:root", "a1:3:normal", "a2:2:normal", "a3:4:normal", "a4:5:normal", "a5:6:normal",
    ]);
    expect(model.links).toEqual({ a0: { children: ["a1", "a2", "a3"] }, a1: { children: ["a4", "a5"] }, a2: {}, a3: {}, a4: {}, a5: {} });
  });

  it("skips childless parents marked by consecutive nulls", () => {
    const model = parseNaryTree([1, null, 2, 3, 4, 5, null, null, 6, 7, null, 8, null, 9, 10, null, null, 11, null, 12, null, 13, null, null, 14], "root", "b");

    expect(model.nodes).toHaveLength(14);
    expect(model.links?.b0).toEqual({ children: ["b1", "b2", "b3", "b4"] });
    expect(model.links?.b1).toEqual({});
    expect(model.links?.b2).toEqual({ children: ["b5", "b6"] });
    expect(model.links?.b3).toEqual({ children: ["b7"] });
    expect(model.links?.b4).toEqual({ children: ["b8", "b9"] });
    expect(model.links?.b6).toEqual({ children: ["b10"] });
    expect(model.links?.b10).toEqual({ children: ["b13"] });
  });

  it("returns an empty tree for [] and rejects values no parent can reach", () => {
    expect(parseNaryTree([], "root", "a").nodes).toEqual([]);
    expect(parseNaryTree([1], "root", "a").nodes).toEqual([{ id: "a0", label: "1", role: "root" }]);
    expect(parseNaryTree([1, null, 2, null, null, null], "root", "a").nodes).toHaveLength(2);
    expect(() => parseNaryTree([1, null, 2, null, null, null, 3], "root", "a")).toThrow(/unreachable/);
  });

  it("accepts only flat level order with a null after the root", () => {
    expect(isNaryTree([1, null, 3, 2])).toBe(true);
    expect(isNaryTree([1])).toBe(true);
    expect(isNaryTree([])).toBe(true);
    expect(isNaryTree([1, 2, 3])).toBe(false);
    expect(isNaryTree([null, 1])).toBe(false);
    expect(isNaryTree([[1], [2]])).toBe(false);
    expect(isNaryTree(1)).toBe(false);
  });
});

const PYTHON_429 = `"""
# Definition for a Node.
class Node:
    def __init__(self, val: Optional[int] = None, children: Optional[List['Node']] = None):
        self.val = val
        self.children = children
"""

class Solution:
    def levelOrder(self, root: 'Node') -> List[List[int]]:
        pass`;

const JS_559 = `/**
 * // Definition for a _Node.
 * function _Node(val,children) {
 *    this.val = val === undefined ? null : val;
 *    this.children = children === undefined ? null : children;
 * };
 */

/**
 * @param {_Node|null} root
 * @return {number}
 */
var maxDepth = function(root) {
};`;

const CPP_589 = `/*
class Node {
public:
    int val;
    vector<Node*> children;
};
*/

class Solution {
public:
    vector<int> preorder(Node* root) {
    }
};`;

describe("N-ary detection", () => {
  it("flags Node params when the stub defines children", () => {
    for (const [code, lang] of [[PYTHON_429, "python3"], [JS_559, "javascript"], [CPP_589, "cpp"]] as const) {
      const signature = parseSignature(code, lang);
      expect(signature?.params[0]?.nary, lang).toBe(true);
      expect(detectRole(signature?.params[0], [1, null, 3, 2, 4, null, 5, 6]), lang).toEqual({ kind: "nary-tree" });
      expect(buildPanes("[1,null,3,2,4,null,5,6]", signature).panes[0]?.model.kind, lang).toBe("nary-tree");
    }
  });

  it("trusts the metadata flag but leaves Node graphs, TreeNodes and children-free stubs alone", () => {
    const graph = { name: "node", type: "'Node'", nary: true };
    expect(detectRole(graph, [[2, 4], [1, 3], [2, 4], [1, 3]])).toEqual({ kind: "graph" });
    expect(detectRole({ name: "root", type: "'Node'" }, [1, null, 3, 2])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "root", type: "TreeNode", nary: true }, [1, null, 3, 2])).toEqual({ kind: "binary-tree" });
    expect(detectRole({ name: "root", type: "integer", nary: true }, [1, null, 3, 2])).toEqual({ kind: "nary-tree" });
    expect(detectRole({ name: "p", type: "integer", nary: true }, 5)).toEqual({ kind: "ignore" });
    expect(parseSignature("class Solution:\n    def connect(self, root: 'Node') -> 'Node':\n        pass", "python3")?.params[0]?.nary).toBeUndefined();
  });

  it("draws an N-ary tree on request and explains a value that does not fit", () => {
    const signature = { method: "", params: [{ name: "root", type: "integer" }] };
    expect(buildPanes("[1,null,2,3]", signature, { override: "nary-tree" }).panes[0]?.model.links?.a0).toEqual({ children: ["a1", "a2"] });
    expect(buildPanes("[1,2,3]", signature, { override: "nary-tree" }).failures).toEqual([
      { paramName: "root", reason: "root is not a valid n-ary tree." },
    ]);
  });
});
