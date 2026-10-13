import { describe, expect, it } from "vitest";

import { parseSignature } from "./signature.js";

describe("parseSignature", () => {
  it("parses C++ with references and pointers", () => {
    const code = [
      "class Solution {",
      "public:",
      "    vector<int> twoSum(vector<int>& nums, int target) {",
      "        ",
      "    }",
      "};",
    ].join("\n");
    expect(parseSignature(code, "cpp")).toEqual({
      method: "twoSum",
      params: [
        { type: "vector<int>", name: "nums" },
        { type: "int", name: "target" },
      ],
    });
    expect(parseSignature("class Solution {\npublic:\n    TreeNode* invertTree(TreeNode* root) {\n    }\n};", "cpp")).toEqual({
      method: "invertTree",
      params: [{ type: "TreeNode*", name: "root" }],
    });
  });

  it("parses C", () => {
    const code = "int* twoSum(int* nums, int numsSize, int target, int* returnSize) {\n}";
    expect(parseSignature(code, "c")).toEqual({
      method: "twoSum",
      params: [
        { type: "int*", name: "nums" },
        { type: "int", name: "numsSize" },
        { type: "int", name: "target" },
        { type: "int*", name: "returnSize" },
      ],
    });
  });

  it("parses Java with array and generic types", () => {
    const code = [
      "class Solution {",
      "    public List<List<Integer>> levelOrder(TreeNode root, int[] nums, Map<String, Integer> counts) {",
      "        ",
      "    }",
      "}",
    ].join("\n");
    expect(parseSignature(code, "java")).toEqual({
      method: "levelOrder",
      params: [
        { type: "TreeNode", name: "root" },
        { type: "int[]", name: "nums" },
        { type: "Map<String, Integer>", name: "counts" },
      ],
    });
  });

  it("parses C#", () => {
    const code = "public class Solution {\n    public int[] TwoSum(int[] nums, int target) {\n        \n    }\n}";
    expect(parseSignature(code, "csharp")).toEqual({
      method: "TwoSum",
      params: [
        { type: "int[]", name: "nums" },
        { type: "int", name: "target" },
      ],
    });
  });

  it("parses Python 3 and drops self", () => {
    const code = [
      "class Solution:",
      "    def twoSum(self, nums: List[int], target: int) -> List[int]:",
      "        ",
    ].join("\n");
    expect(parseSignature(code, "python3")).toEqual({
      method: "twoSum",
      params: [
        { type: "List[int]", name: "nums" },
        { type: "int", name: "target" },
      ],
    });
  });

  it("parses untyped Python 2", () => {
    const code = [
      "class Solution(object):",
      "    def twoSum(self, nums, target):",
      "        \"\"\"",
      "        :type nums: List[int]",
      "        \"\"\"",
    ].join("\n");
    expect(parseSignature(code, "python")).toEqual({
      method: "twoSum",
      params: [
        { type: "", name: "nums" },
        { type: "", name: "target" },
      ],
    });
  });

  it("skips Python constructors and ignores commented-out definitions", () => {
    const code = [
      "class Solution:",
      "    # def fake(self, x: int):",
      "    def __init__(self, size: int):",
      "        pass",
      "    def search(self, root: Optional[TreeNode], val: int) -> Optional[TreeNode]:",
      "        pass",
    ].join("\n");
    expect(parseSignature(code, "python3")).toEqual({
      method: "search",
      params: [
        { type: "Optional[TreeNode]", name: "root" },
        { type: "int", name: "val" },
      ],
    });
  });

  it("parses JavaScript and fills types from JSDoc", () => {
    const code = [
      "/**",
      " * @param {number[]} nums",
      " * @param {number} target",
      " * @return {number[]}",
      " */",
      "var twoSum = function(nums, target) {",
      "    ",
      "};",
    ].join("\n");
    expect(parseSignature(code, "javascript")).toEqual({
      method: "twoSum",
      params: [
        { type: "number[]", name: "nums" },
        { type: "number", name: "target" },
      ],
    });
  });

  it("parses TypeScript functions and arrow-free assignments", () => {
    expect(parseSignature("function twoSum(nums: number[], target: number): number[] {\n}", "typescript")).toEqual({
      method: "twoSum",
      params: [
        { type: "number[]", name: "nums" },
        { type: "number", name: "target" },
      ],
    });
    expect(parseSignature("const maxDepth = function(root: TreeNode | null): number {\n};", "typescript")).toEqual({
      method: "maxDepth",
      params: [{ type: "TreeNode | null", name: "root" }],
    });
  });

  it("parses Go", () => {
    expect(parseSignature("func twoSum(nums []int, target int) []int {\n}", "golang")).toEqual({
      method: "twoSum",
      params: [
        { type: "[]int", name: "nums" },
        { type: "int", name: "target" },
      ],
    });
  });

  it("parses Rust", () => {
    const code = "impl Solution {\n    pub fn two_sum(nums: Vec<i32>, target: i32) -> Vec<i32> {\n    }\n}";
    expect(parseSignature(code, "rust")).toEqual({
      method: "two_sum",
      params: [
        { type: "Vec<i32>", name: "nums" },
        { type: "i32", name: "target" },
      ],
    });
  });

  it("parses Kotlin", () => {
    expect(parseSignature("class Solution {\n    fun twoSum(nums: IntArray, target: Int): IntArray {\n    }\n}", "kotlin")).toEqual({
      method: "twoSum",
      params: [
        { type: "IntArray", name: "nums" },
        { type: "Int", name: "target" },
      ],
    });
  });

  it("parses Swift with external labels", () => {
    expect(parseSignature("class Solution {\n    func twoSum(_ nums: [Int], _ target: Int) -> [Int] {\n    }\n}", "swift")).toEqual({
      method: "twoSum",
      params: [
        { type: "[Int]", name: "nums" },
        { type: "Int", name: "target" },
      ],
    });
  });

  it("parses Scala", () => {
    expect(parseSignature("object Solution {\n    def twoSum(nums: Array[Int], target: Int): Array[Int] = {\n    }\n}", "scala")).toEqual({
      method: "twoSum",
      params: [
        { type: "Array[Int]", name: "nums" },
        { type: "Int", name: "target" },
      ],
    });
  });

  it("parses Ruby and fills types from YARD tags", () => {
    const code = [
      "# @param {Integer[]} nums",
      "# @param {Integer} target",
      "# @return {Integer[]}",
      "def two_sum(nums, target)",
      "    ",
      "end",
    ].join("\n");
    expect(parseSignature(code, "ruby")).toEqual({
      method: "two_sum",
      params: [
        { type: "Integer[]", name: "nums" },
        { type: "Integer", name: "target" },
      ],
    });
  });

  it("parses PHP parameters with PHPDoc types", () => {
    const code = [
      "class Solution {",
      "    /**",
      "     * @param Integer[] $nums",
      "     * @param Integer $target",
      "     */",
      "    function twoSum($nums, $target) {",
      "    }",
      "}",
    ].join("\n");
    const signature = parseSignature(code, "php");
    expect(signature?.method).toBe("twoSum");
    expect(signature?.params).toEqual([
      { type: "Integer[]", name: "nums" },
      { type: "Integer", name: "target" },
    ]);
  });

  it("ignores block and line comments in C-style languages", () => {
    const code = [
      "class Solution {",
      "    /* int fake(int a) { */",
      "    // int other(int b) {",
      "    public int climbStairs(int n) {",
      "    }",
      "}",
    ].join("\n");
    expect(parseSignature(code, "java")).toEqual({
      method: "climbStairs",
      params: [{ type: "int", name: "n" }],
    });
  });

  it("skips control-flow keywords and constructors", () => {
    const code = [
      "class Solution {",
      "public:",
      "    Solution() {",
      "    }",
      "    int fib(int n) {",
      "        if (n < 2) {",
      "        }",
      "    }",
      "};",
    ].join("\n");
    expect(parseSignature(code, "cpp")).toEqual({
      method: "fib",
      params: [{ type: "int", name: "n" }],
    });
  });

  it("falls back to C-style parsing for unknown languages", () => {
    expect(parseSignature("int solve(int n) {\n}", "dart")).toEqual({
      method: "solve",
      params: [{ type: "int", name: "n" }],
    });
  });

  it("flags params when the code declares or follows a random pointer", () => {
    const stubs: Array<[string, string]> = [
      ["python3", "class Node:\n    def __init__(self, x: int, next: 'Node' = None, random: 'Node' = None):\n        self.random = random\nclass Solution:\n    def copyRandomList(self, head: 'Optional[Node]') -> 'Optional[Node]':\n        pass"],
      ["java", "/*\nclass Node {\n    int val;\n    Node next;\n    Node random;\n}\n*/\nclass Solution {\n    public Node copyRandomList(Node head) {\n    }\n}"],
      ["golang", "/**\n * type Node struct {\n *     Val int\n *     Next *Node\n *     Random *Node\n * }\n */\nfunc copyRandomList(head *Node) *Node {\n}"],
      ["javascript", "/**\n * function _Node(val, next, random) {\n *    this.random = random;\n * };\n */\n/**\n * @param {_Node} head\n */\nvar copyRandomList = function(head) {\n};"],
      ["ruby", "# class Node\n#     attr_accessor :val, :next, :random\n# end\n# @param {Node} node\ndef copyRandomList(head)\nend"],
    ];
    for (const [lang, code] of stubs) {
      expect(parseSignature(code, lang)?.params[0]?.random, lang).toBe(true);
    }
  });

  it("does not flag random pointer trees as random lists", () => {
    const python = "# class Node:\n#     def __init__(self, val=0, left=None, right=None, random=None):\n#         self.random = random\nclass Solution:\n    def copyRandomBinaryTree(self, root: 'Optional[Node]') -> 'Optional[NodeCopy]':\n        pass";
    const java = "/*\nclass Node {\n    int val;\n    Node left;\n    Node right;\n    Node random;\n}\n*/\nclass Solution {\n    public NodeCopy copyRandomBinaryTree(Node root) {\n    }\n}";
    expect(parseSignature(python, "python3")?.params[0]?.random).toBeUndefined();
    expect(parseSignature(java, "java")?.params[0]?.random).toBeUndefined();
  });

  it("does not flag params for the random module or Random class", () => {
    const python = "import random\nclass Solution:\n    def cloneGraph(self, node: Optional['Node']) -> Optional['Node']:\n        random.shuffle([])";
    const java = "class Solution {\n    public Node cloneGraph(Node node) {\n        Random r = new Random();\n    }\n}";
    expect(parseSignature(python, "python3")?.params[0]?.random).toBeUndefined();
    expect(parseSignature(java, "java")?.params[0]?.random).toBeUndefined();
  });

  it("returns null without a usable signature", () => {
    expect(parseSignature("", "python3")).toBeNull();
    expect(parseSignature("class Solution:\n    def noop(self) -> None:\n        pass", "python3")).toBeNull();
    expect(parseSignature("int main() {\n}", "cpp")).toBeNull();
  });
});
