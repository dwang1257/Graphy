import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { buildTrace, type Trace } from "../core/trace.js";
import { traceTextForCase } from "../core/traceCases.js";
import { stripCheckBody, TRACE_SENTINEL } from "../core/traceWire.js";
import { parseGraph, type GraphOptions } from "../core/parse/graph.js";
import { parseMatrix } from "../core/parse/matrix.js";
import { parseNaryTree } from "../core/parse/naryTree.js";
import type { GNode, GraphModel, Links, Pane } from "../core/types.js";
import { GRAPHY_TRACE_MARK, instrumentPython, instrumentRunBody } from "./instrument.js";

function hasPython(): boolean {
  try {
    const out = execFileSync("python3", ["-c", "import sys; print(sys.version_info >= (3, 11))"], { encoding: "utf8" });
    return out.trim() === "True";
  } catch {
    return false;
  }
}

const PYTHON = hasPython();
const dir = mkdtempSync(join(tmpdir(), "graphy-trace-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PRELUDE = `import io, json, sys, time
from collections import deque
from typing import List, Optional

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next

def mk_tree(arr):
    if not arr or arr[0] is None:
        return None
    root = TreeNode(arr[0])
    q = deque([root])
    i = 1
    while q and i < len(arr):
        n = q.popleft()
        if i < len(arr) and arr[i] is not None:
            n.left = TreeNode(arr[i])
            q.append(n.left)
        i += 1
        if i < len(arr) and arr[i] is not None:
            n.right = TreeNode(arr[i])
            q.append(n.right)
        i += 1
    return root

class Node:
    def __init__(self, val=0, neighbors=None):
        self.val = val
        self.neighbors = neighbors if neighbors is not None else []

def mk_graph(adj):
    if not adj:
        return None
    nodes = [Node(i + 1) for i in range(len(adj))]
    for i, nb in enumerate(adj):
        nodes[i].neighbors = [nodes[j - 1] for j in nb]
    return nodes[0]

def mk_list(arr):
    d = ListNode()
    c = d
    for v in arr:
        c.next = ListNode(v)
        c = c.next
    return d.next

def ser(v):
    if isinstance(v, TreeNode):
        out, q = [], deque([v])
        while q:
            n = q.popleft()
            if n is None:
                out.append(None)
                continue
            out.append(n.val)
            q.append(n.left)
            q.append(n.right)
        while out and out[-1] is None:
            out.pop()
        return out
    if isinstance(v, Node):
        return v.val
    if isinstance(v, ListNode):
        out = []
        while v is not None and len(out) < 10000:
            out.append(v.val)
            v = v.next
        return out
    return v

def clean():
    return all(k not in c.__dict__ for c in (TreeNode, ListNode) for k in ("val", "__setattr__", "__getattribute__"))
`;

interface CaseResult {
  stdout: string;
  ret: unknown;
  err: string | null;
  clean: boolean;
  seconds: number;
  cpu: number;
}

type Conv = "tree" | "list" | "graph" | "raw";

function runCases(code: string, method: string, cases: unknown[][], conv: Conv[], instrument = true): CaseResult[] {
  const driver = `
cases = json.loads(${JSON.stringify(JSON.stringify(cases))})
conv = ${JSON.stringify(conv)}
real = sys.stdout
for c in cases:
    args = [mk_tree(v) if k == "tree" else mk_list(v) if k == "list" else mk_graph(v) if k == "graph" else v for v, k in zip(c, conv)]
    buf = io.StringIO()
    sys.stdout = buf
    err = None
    ret = None
    start = time.perf_counter()
    cpu = time.process_time()
    try:
        ret = getattr(Solution(), ${JSON.stringify(method)})(*args)
    except Exception as e:
        err = type(e).__name__
    seconds = time.perf_counter() - start
    cpu = time.process_time() - cpu
    sys.stdout = real
    print(json.dumps({"stdout": buf.getvalue(), "ret": ser(ret), "err": err, "clean": clean(), "seconds": seconds, "cpu": cpu}))
`;
  const file = join(dir, `case-${Math.random().toString(36).slice(2)}.py`);
  writeFileSync(file, `${PRELUDE}\n${instrument ? instrumentPython(code) : code}\n${driver}`);
  const result = spawnSync("python3", [file], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim().split("\n").map((line) => JSON.parse(line) as CaseResult);
}

function treePane(values: Array<number | null>, id = "a", title = "root"): Pane {
  const nodes: GNode[] = [];
  const links: Links = {};
  const model: GraphModel = { kind: "binary-tree", directed: true, title, nodes, edges: [], ranks: [], links };
  if (values.length === 0 || values[0] === null || values[0] === undefined) return { id, title, model };
  nodes.push({ id: `${id}0`, label: String(values[0]), role: "root" });
  links[`${id}0`] = {};
  const queue = [`${id}0`];
  let cursor = 1;
  while (queue.length > 0 && cursor < values.length) {
    const parent = queue.shift()!;
    for (const side of ["left", "right"] as const) {
      if (cursor >= values.length) break;
      const raw = values[cursor];
      const child = `${id}${cursor}`;
      cursor += 1;
      if (raw === null || raw === undefined) continue;
      nodes.push({ id: child, label: String(raw), role: "normal" });
      links[child] = {};
      links[parent]![side] = child;
      queue.push(child);
    }
  }
  return { id, title, model };
}

function listPane(values: number[], id = "a", title = "head"): Pane {
  const ids = values.map((_, i) => `${id}${i}`);
  const links: Links = {};
  ids.forEach((node, i) => {
    links[node] = ids[i + 1] ? { next: ids[i + 1] } : {};
  });
  return {
    id,
    title,
    model: {
      kind: "linked-list",
      directed: true,
      title,
      nodes: values.map((v, i) => ({ id: ids[i]!, label: String(v), role: i === 0 ? "root" : "normal" })),
      edges: [],
      ranks: [],
      links,
      listGroups: ids.length > 0 ? [ids] : [],
    },
  };
}

function traceLines(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line.startsWith(TRACE_SENTINEL));
}

function labelsOf(trace: Trace, ids: readonly string[]): string[] {
  const last = trace.frames.at(-1)!;
  return ids.map((id) => last.labels[id] ?? last.topology.nodes[id]?.label ?? id);
}

const T = [1, 2, 3, 4, 5, null, 6];

const order = (body: string) => `class Solution:
    def order(self, root: Optional[TreeNode]) -> List[int]:
        res = []
        def dfs(node):
            if not node:
                return
${body}
        dfs(root)
        return res
`;

const PRE = order("            res.append(node.val)\n            dfs(node.left)\n            dfs(node.right)");
const IN = order("            dfs(node.left)\n            res.append(node.val)\n            dfs(node.right)");
const POST = order("            dfs(node.left)\n            dfs(node.right)\n            res.append(node.val)");

const BST_DELETE = `class Solution:
    def deleteNode(self, root: Optional[TreeNode], key: int) -> Optional[TreeNode]:
        if not root:
            return None
        if key < root.val:
            root.left = self.deleteNode(root.left, key)
        elif key > root.val:
            root.right = self.deleteNode(root.right, key)
        else:
            if not root.left:
                return root.right
            if not root.right:
                return root.left
            cur = root.right
            while cur.left:
                cur = cur.left
            root.val = cur.val
            root.right = self.deleteNode(root.right, root.val)
        return root
`;

const REVERSE = `class Solution:
    def reverseList(self, head: Optional[ListNode]) -> Optional[ListNode]:
        prev = None
        curr = head
        while curr:
            nxt = curr.next
            curr.next = prev
            prev = curr
            curr = nxt
        return prev
`;

const REMOVE_NTH = `class Solution:
    def removeNthFromEnd(self, head: Optional[ListNode], n: int) -> Optional[ListNode]:
        dummy = ListNode(0, head)
        fast = slow = dummy
        for _ in range(n + 1):
            fast = fast.next
        while fast:
            fast = fast.next
            slow = slow.next
        slow.next = slow.next.next
        return dummy.next
`;

const MERGE = `class Solution:
    def mergeTwoLists(self, list1: Optional[ListNode], list2: Optional[ListNode]) -> Optional[ListNode]:
        dummy = ListNode()
        tail = dummy
        while list1 and list2:
            if list1.val <= list2.val:
                tail.next = list1
                list1 = list1.next
            else:
                tail.next = list2
                list2 = list2.next
            tail = tail.next
        tail.next = list1 or list2
        return dummy.next
`;

describe("instrumentPython", () => {
  it("appends the tracer once", () => {
    const once = instrumentPython(REVERSE);
    expect(once).toContain(GRAPHY_TRACE_MARK);
    expect(instrumentPython(once)).toBe(once);
  });

  it("embeds the sentinel as an escape so the Python source stays ASCII", () => {
    expect(instrumentPython(REVERSE)).not.toContain(TRACE_SENTINEL);
    expect(instrumentPython(REVERSE)).toContain("\\ue000");
  });
});

describe("instrumentRunBody", () => {
  it("rewrites python3 Run payloads and leaves Python 2 and C++ untouched", () => {
    const result = instrumentRunBody(JSON.stringify({ data_input: "[4,2,7]", typed_code: REVERSE, lang: "python3" }));
    expect(result).toContain(GRAPHY_TRACE_MARK);
    expect(JSON.parse(result ?? "{}")).toMatchObject({ data_input: "[4,2,7]", lang: "python3" });
    expect(instrumentRunBody(JSON.stringify({ typed_code: REVERSE, lang: "python" }))).toBeNull();
    expect(instrumentRunBody(JSON.stringify({ typed_code: "class Solution {};", lang: "cpp" }))).toBeNull();
    expect(instrumentRunBody("null")).toBeNull();
  });
});

describe.skipIf(!PYTHON)("python tracer", () => {
  it.each([
    ["preorder", PRE, ["1", "2", "4", "5", "3", "6"]],
    ["inorder", IN, ["1", "2", "4", "5", "3", "6"]],
    ["postorder", POST, ["1", "2", "4", "5", "3", "6"]],
  ])("marks nodes visited in %s as the walk lands on them", (_name, code, expected) => {
    const [result] = runCases(code, "order", [[T]], ["tree"]);
    expect(result!.clean).toBe(true);
    const trace = buildTrace(result!.stdout, [treePane(T)]);
    expect(labelsOf(trace, trace.frames.at(-1)!.visited)).toEqual(expected);
  });

  it("gives each postorder visit its own frame", () => {
    const [result] = runCases(POST, "order", [[T]], ["tree"]);
    const trace = buildTrace(result!.stdout, [treePane(T)]);
    const counts = trace.frames.map((frame) => frame.visited.length);
    counts.slice(1).forEach((count, i) => expect(count - counts[i]!).toBeLessThanOrEqual(1));
    expect(counts.at(-1)).toBe(6);
  });

  it.each([
    ["search in a BST", `class Solution:
    def searchBST(self, root: Optional[TreeNode], val: int) -> Optional[TreeNode]:
        while root and root.val != val:
            root = root.left if val < root.val else root.right
        return root
`, "searchBST", [[4, 2, 7, 1, 3], 3], ["tree", "raw"] as Conv[], [treePane([4, 2, 7, 1, 3])]],
    ["binary number in a list", `class Solution:
    def getDecimalValue(self, head: Optional[ListNode]) -> int:
        n = 0
        while head:
            n = n * 2 + head.val
            head = head.next
        return n
`, "getDecimalValue", [[1, 0, 1]], ["list"] as Conv[], [listPane([1, 0, 1])]],
  ])("deletes nothing in a read-only %s that moves its parameter", (_name, code, method, args, conv, panes) => {
    const [result] = runCases(code, method, [args], conv);
    const trace = buildTrace(result!.stdout, panes);
    expect(trace.frames.length).toBeGreaterThan(2);
    expect(trace.frames.every((frame) => frame.topology.deleted.size === 0)).toBe(true);
  });

  it("writes one line per call with the call index and nothing for calls it cannot draw", () => {
    const results = runCases(PRE, "order", [[T], [[]], [T]], ["tree"]);
    expect(traceLines(results[0]!.stdout)[0]?.startsWith(`${TRACE_SENTINEL}0 `)).toBe(true);
    expect(results[1]!.stdout).toBe("");
    expect(traceLines(results[2]!.stdout)).toHaveLength(1);
    expect(traceLines(results[2]!.stdout)[0]?.startsWith(`${TRACE_SENTINEL}2 `)).toBe(true);
  });

  it("keeps user prints in place and restores the node classes", () => {
    const code = `class Solution:
    def order(self, root: Optional[TreeNode]) -> int:
        print("before")
        x = root.val
        print("after")
        return x
`;
    const [result] = runCases(code, "order", [[T]], ["tree"]);
    const lines = result!.stdout.trimEnd().split("\n");
    expect(lines.slice(0, 2)).toEqual(["before", "after"]);
    expect(lines[2]?.startsWith(TRACE_SENTINEL)).toBe(true);
    expect(result!.clean).toBe(true);
  });

  it("keeps user prints that contain the sentinel and still finds the trace", () => {
    const code = `class Solution:
    def order(self, root: Optional[TreeNode]) -> int:
        print("x\\ue000y weird")
        print("\\ue0000 z", end="")
        node = root.left
        return node.val
`;
    const [result] = runCases(code, "order", [[T]], ["tree"]);
    const plain = runCases(code, "order", [[T]], ["tree"], false)[0]!.stdout;
    expect(plain).toBe(`x${TRACE_SENTINEL}y weird\n${TRACE_SENTINEL}0 z`);
    expect(stripCheckBody({ std_output_list: [result!.stdout] })).toEqual({ std_output_list: [plain] });
    const trace = buildTrace(traceTextForCase({ stdoutByCase: [result!.stdout] }, 0), [treePane(T)]);
    expect(trace.frames.at(-2)!.pointers.node).toBe("a1");
  });

  it("writes a partial line and re-raises when the solution throws", () => {
    const code = `class Solution:
    def order(self, root: Optional[TreeNode]) -> int:
        node = root.left
        x = node.val
        raise ValueError("boom")
`;
    const [result] = runCases(code, "order", [[T]], ["tree"]);
    expect(result!.err).toBe("ValueError");
    expect(result!.clean).toBe(true);
    expect(traceLines(result!.stdout)).toHaveLength(1);
    expect(traceLines(result!.stdout)[0]).not.toContain("^");
  });

  it("stays silent when there is nothing to draw", () => {
    const code = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
`;
    const [result] = runCases(code, "twoSum", [[[2, 7, 11, 15], 9]], ["raw", "raw"]);
    expect(result!.stdout).toBe("");
  });

  it("skips inputs above the node limit at close to native speed", () => {
    const big = Array.from({ length: 3000 }, (_, i) => i);
    const plain = runCases(PRE, "order", [[big], [big], [big]], ["tree"], false);
    const traced = runCases(PRE, "order", [[big], [big], [big]], ["tree"]);
    expect(traced.every((result) => result.stdout === "")).toBe(true);
    const fastest = (results: CaseResult[]) => Math.min(...results.map((result) => result.seconds));
    expect(fastest(traced)).toBeLessThan(fastest(plain) * 3 + 0.002);
  });

  it("stops recording after the step cap and marks the trace truncated", () => {
    const code = `class Solution:
    def walk(self, head: Optional[ListNode]) -> int:
        n = 0
        for _ in range(10000):
            cur = head
            while cur:
                n += 1
                cur = cur.next
        return n
`;
    const [result] = runCases(code, "walk", [[[1, 2, 3, 4, 5]]], ["list"]);
    expect(result!.ret).toBe(50000);
    expect(result!.clean).toBe(true);
    expect(result!.stdout.trimEnd().endsWith(" ~")).toBe(true);
    expect(buildTrace(result!.stdout, [listPane([1, 2, 3, 4, 5])]).truncated).toBe(true);
  });

  it("gives every allocated node its own id even when Python reuses memory", () => {
    const code = `class Solution:
    def churn(self, head: Optional[ListNode]) -> int:
        total = 0
        for i in range(40):
            tmp = ListNode(i)
            total += tmp.val
            tmp = None
        return total
`;
    const [result] = runCases(code, "churn", [[[1]]], ["list"]);
    const allocs = result!.stdout.match(/\+lz\d+/g) ?? [];
    expect(allocs).toHaveLength(40);
    expect(new Set(allocs).size).toBe(40);
  });

  it("shows a BST two-child delete as one relabel and a deleted successor", () => {
    const input = [5, 3, 6, 2, 4, null, 7];
    const [result] = runCases(BST_DELETE, "deleteNode", [[input, 3]], ["tree", "raw"]);
    expect(result!.ret).toEqual([5, 4, 6, 2, null, null, 7]);
    const trace = buildTrace(result!.stdout, [treePane(input)]);
    const relabel = trace.frames.findIndex((frame) => frame.labels.a1 === "4");
    expect(relabel).toBeGreaterThan(0);
    expect(trace.frames[relabel - 1]!.labels.a1).toBeUndefined();
    const last = trace.frames.at(-1)!;
    expect([...last.topology.deleted]).toEqual(["a4"]);
    expect(last.topology.links.a1).toEqual({ left: "a3" });
    expect(last.current).toBe("a0");
    expect(last.dimmed).toEqual([]);
  });

  it("dims everything when the whole tree is deleted", () => {
    const [result] = runCases(BST_DELETE, "deleteNode", [[[5], 5]], ["tree", "raw"]);
    const trace = buildTrace(result!.stdout, [treePane([5])]);
    expect(trace.frames.at(-1)!.dimmed).toEqual(["a0"]);
  });

  it("reverses a list without deleting anything and ends on the new head", () => {
    const [result] = runCases(REVERSE, "reverseList", [[[1, 2, 3, 4, 5]]], ["list"]);
    const trace = buildTrace(result!.stdout, [listPane([1, 2, 3, 4, 5])]);
    const last = trace.frames.at(-1)!;
    expect(last.topology.deleted.size).toBe(0);
    expect(last.current).toBe("a4");
    expect(last.topology.links.a4).toEqual({ next: "a3" });
    expect(last.topology.links.a0).toEqual({});
    const names = new Set(trace.frames.flatMap((frame) => Object.keys(frame.pointers)));
    expect(names).toEqual(new Set(["head", "curr", "nxt", "prev"]));
    expect(Buffer.byteLength(result!.stdout)).toBeLessThan(220);
  });

  it("deletes the removed node and dims the dummy", () => {
    const [result] = runCases(REMOVE_NTH, "removeNthFromEnd", [[[1, 2, 3, 4, 5], 2]], ["list", "raw"]);
    const trace = buildTrace(result!.stdout, [listPane([1, 2, 3, 4, 5])]);
    const last = trace.frames.at(-1)!;
    expect([...last.topology.deleted]).toEqual(["a3"]);
    expect(last.topology.links.a2).toEqual({ next: "a4" });
    expect(last.dimmed).toEqual(["z0"]);
  });

  it("merges two input lists into one chain behind the dummy", () => {
    const [result] = runCases(MERGE, "mergeTwoLists", [[[1, 2, 4], [1, 3, 4]]], ["list", "list"]);
    const trace = buildTrace(result!.stdout, [listPane([1, 2, 4], "a", "list1"), listPane([1, 3, 4], "b", "list2")]);
    const last = trace.frames.at(-1)!;
    const chain: string[] = [];
    for (let id: string | undefined = "z0"; id; id = last.topology.links[id]?.next) chain.push(id);
    expect(chain).toEqual(["z0", "a0", "b0", "a1", "b1", "a2", "b2"]);
    expect(last.dimmed).toEqual(["z0"]);
  });

  it("swaps two labels in a single frame", () => {
    const code = `class Solution:
    def swap(self, head: Optional[ListNode]) -> Optional[ListNode]:
        a, b = head, head.next.next
        a.val, b.val = b.val, a.val
        return head
`;
    const [result] = runCases(code, "swap", [[[1, 2, 3]]], ["list"]);
    const trace = buildTrace(result!.stdout, [listPane([1, 2, 3])]);
    const swapped = trace.frames.findIndex((frame) => frame.labels.a0 === "3");
    expect(trace.frames[swapped]!.labels.a2).toBe("1");
    expect(trace.frames[swapped - 1]!.labels.a2).toBeUndefined();
  });

  it("allocates nodes created by the solution and links them in", () => {
    const code = `class Solution:
    def insertIntoBST(self, root: Optional[TreeNode], val: int) -> Optional[TreeNode]:
        node = TreeNode(val)
        cur = root
        while True:
            if val < cur.val:
                if not cur.left:
                    cur.left = node
                    return root
                cur = cur.left
            else:
                if not cur.right:
                    cur.right = node
                    return root
                cur = cur.right
`;
    const input = [4, 2, 7, 1, 3];
    const [result] = runCases(code, "insertIntoBST", [[input, 5]], ["tree", "raw"]);
    const trace = buildTrace(result!.stdout, [treePane(input)]);
    const floating = trace.frames.findIndex((frame) => frame.topology.nodes.z0 !== undefined);
    expect(trace.frames[floating]!.topology.nodes.z0?.label).toBe("5");
    expect(trace.frames[floating]!.topology.links.a2).toEqual({});
    expect(trace.frames.at(-1)!.topology.links.a2).toEqual({ left: "z0" });
  });
});

function gridPane(values: unknown[][]): Pane {
  return { id: "a", title: "grid", model: parseMatrix(values as never, "grid") };
}

function gridTrace(code: string, method: string, args: unknown[]): { trace: Trace; ret: unknown } {
  const [result] = runCases(code, method, [args], args.map(() => "raw"));
  expect(result!.err).toBeNull();
  return { trace: buildTrace(result!.stdout, [gridPane(args[0] as unknown[][])]), ret: result!.ret };
}

function cellsOf(rows: unknown[][], trace: Trace): string[][] {
  const last = trace.frames.at(-1)!;
  return rows.map((row, r) => row.map((value, c) => last.labels[`a${r}.${c}`] ?? String(value)));
}

function moves(trace: Trace, name: string): string[] {
  const out: string[] = [];
  for (const frame of trace.frames) {
    const at = frame.pointers[name];
    if (at !== undefined && out.at(-1) !== at) out.push(at);
  }
  return out;
}

const ORANGES = `class Solution:
    def orangesRotting(self, grid: List[List[int]]) -> int:
        rows, cols = len(grid), len(grid[0])
        q = deque()
        fresh = 0
        for r in range(rows):
            for c in range(cols):
                if grid[r][c] == 2:
                    q.append((r, c))
                elif grid[r][c] == 1:
                    fresh += 1
        minutes = 0
        while q and fresh:
            for _ in range(len(q)):
                r, c = q.popleft()
                for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nr, nc = r + dr, c + dc
                    if 0 <= nr < rows and 0 <= nc < cols and grid[nr][nc] == 1:
                        grid[nr][nc] = 2
                        fresh -= 1
                        q.append((nr, nc))
            minutes += 1
        return -1 if fresh else minutes
`;

const DIAGONAL = `from collections import defaultdict
class Solution:
    def diagonalSort(self, mat: List[List[int]]) -> List[List[int]]:
        m, n = len(mat), len(mat[0])
        d = defaultdict(list)
        for i in range(m):
            for j in range(n):
                d[i - j].append(mat[i][j])
        for k in d:
            d[k].sort(reverse=True)
        for i in range(m):
            for j in range(n):
                mat[i][j] = d[i - j].pop()
        return mat
`;

describe.skipIf(!PYTHON)("python grid tracer", () => {
  it("shows Rotting Oranges cells rotting, the BFS queue and both coordinate pairs", () => {
    const grid = [[2, 1, 1], [1, 1, 0], [0, 1, 1]];
    const { trace, ret } = gridTrace(ORANGES, "orangesRotting", [grid]);
    expect(ret).toBe(4);
    expect(cellsOf(grid, trace)).toEqual([["2", "2", "2"], ["2", "2", "0"], ["0", "2", "2"]]);
    expect(moves(trace, "r,c").slice(0, 9)).toEqual(["a0.0", "a0.1", "a0.2", "a1.0", "a1.1", "a1.2", "a2.0", "a2.1", "a2.2"]);
    expect(moves(trace, "nr,nc")).toContain("a1.0");
    const rotted = trace.frames.findIndex((frame) => frame.labels["a1.0"] === "2");
    expect(trace.frames[rotted]).toMatchObject({ current: "a1.0", pointers: { "r,c": "a0.0", "nr,nc": "a1.0" } });
    expect(trace.frames[rotted]!.visited).toContain("a1.0");
    expect(trace.frames.some((frame) => frame.frontier.length >= 2)).toBe(true);
    expect(trace.frames.at(-1)!.frontier).toEqual([]);
  });

  it("writes Sort the Matrix Diagonally values back into the grid in order", () => {
    const mat = [[3, 3, 1, 1], [2, 2, 1, 2], [1, 1, 1, 2]];
    const sorted = [[1, 1, 1, 1], [1, 2, 2, 2], [1, 2, 3, 3]];
    const { trace, ret } = gridTrace(DIAGONAL, "diagonalSort", [mat]);
    expect(ret).toEqual(sorted);
    expect(cellsOf(mat, trace)).toEqual(sorted.map((row) => row.map(String)));
    const first = trace.frames.findIndex((frame) => frame.labels["a0.0"] === "1");
    expect(trace.frames[first - 1]!.current).toBe("a0.0");
  });

  it("follows the pair each line indexes with", () => {
    const code = `class Solution:
    def spiralOrder(self, matrix: List[List[int]]) -> List[int]:
        res = []
        top, bottom, left, right = 0, len(matrix) - 1, 0, len(matrix[0]) - 1
        while top <= bottom and left <= right:
            for j in range(left, right + 1):
                res.append(matrix[top][j])
            top += 1
            for i in range(top, bottom + 1):
                res.append(matrix[i][right])
            right -= 1
            if top <= bottom:
                for j in range(right, left - 1, -1):
                    res.append(matrix[bottom][j])
                bottom -= 1
            if left <= right:
                for i in range(bottom, top - 1, -1):
                    res.append(matrix[i][left])
                left += 1
        return res
`;
    const { trace } = gridTrace(code, "spiralOrder", [[[1, 2, 3], [4, 5, 6], [7, 8, 9]]]);
    const shown = trace.frames.slice(0, -1);
    const path = shown.flatMap((frame, i) => (i > 0 && frame.current !== shown[i - 1]!.current ? [frame.current] : []));
    expect(path).toEqual(["a0.0", "a0.1", "a0.2", "a1.2", "a2.2", "a2.1", "a2.0", "a1.0", "a1.1"]);
    expect(Object.keys(shown.at(-1)!.pointers)).toEqual(["top,j"]);
    expect(trace.frames.at(-1)!.pointers).toEqual({});
  });

  it("uses the last two tuple fields of heap entries and ignores grid copies", () => {
    const code = `import heapq
class Solution:
    def minimumEffortPath(self, heights: List[List[int]]) -> int:
        R, C = len(heights), len(heights[0])
        best = [row[:] for row in heights]
        h = [(0, 0, 0)]
        seen = set()
        while h:
            d, r, c = heapq.heappop(h)
            if (r, c) in seen:
                continue
            seen.add((r, c))
            if (r, c) == (R - 1, C - 1):
                return d
            for nr, nc in ((r + 1, c), (r, c + 1)):
                if nr < R and nc < C:
                    heapq.heappush(h, (max(d, abs(heights[nr][nc] - heights[r][c])), nr, nc))
        return 0
`;
    const { trace, ret } = gridTrace(code, "minimumEffortPath", [[[1, 2], [3, 8]]]);
    expect(ret).toBe(5);
    const frontier = new Set(trace.frames.flatMap((frame) => frame.frontier));
    expect([...frontier].sort()).toEqual(["a0.0", "a0.1", "a1.0", "a1.1"]);
    expect(trace.frames.at(-1)!.visited).toEqual(expect.arrayContaining(["a0.0", "a1.1"]));
  });

  it("shows a returned grid as the final frame", () => {
    const code = `class Solution:
    def updateMatrix(self, mat: List[List[int]]) -> List[List[int]]:
        m, n = len(mat), len(mat[0])
        dist = [[0 if mat[i][j] == 0 else -1 for j in range(n)] for i in range(m)]
        q = deque((i, j) for i in range(m) for j in range(n) if mat[i][j] == 0)
        while q:
            i, j = q.popleft()
            for ni, nj in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
                if 0 <= ni < m and 0 <= nj < n and dist[ni][nj] == -1:
                    dist[ni][nj] = dist[i][j] + 1
                    q.append((ni, nj))
        return dist
`;
    const mat = [[0, 0, 0], [0, 1, 0], [1, 1, 1]];
    const { trace, ret } = gridTrace(code, "updateMatrix", [mat]);
    expect(ret).toEqual([[0, 0, 0], [0, 1, 0], [1, 2, 1]]);
    expect(cellsOf(mat, trace)).toEqual([["0", "0", "0"], ["0", "1", "0"], ["1", "2", "1"]]);
    expect(trace.frames.at(-1)!.pointers).toEqual({});
    expect(trace.frames.every((frame) => frame.frontier.every((id) => /^a\d\.\d$/.test(id)))).toBe(true);
  });

  it("restores cells written during backtracking and marks visited matrices", () => {
    const code = `class Solution:
    def exist(self, board: List[List[str]], word: str) -> bool:
        R, C = len(board), len(board[0])
        seen = [[False] * C for _ in range(R)]
        def bt(r, c, k):
            if k == len(word):
                return True
            if r < 0 or c < 0 or r >= R or c >= C or board[r][c] != word[k]:
                return False
            seen[r][c] = True
            tmp, board[r][c] = board[r][c], "#"
            found = bt(r + 1, c, k + 1) or bt(r, c + 1, k + 1)
            board[r][c] = tmp
            return found
        return bt(0, 0, 0)
`;
    const board = [["A", "B"], ["C", "D"]];
    const { trace, ret } = gridTrace(code, "exist", [board, "ABD"]);
    expect(ret).toBe(true);
    expect(trace.frames.some((frame) => frame.labels["a0.1"] === "#")).toBe(true);
    expect(cellsOf(board, trace)).toEqual([["A", "B"], ["C", "D"]]);
    expect(trace.frames.at(-1)!.visited).toEqual(expect.arrayContaining(["a0.0", "a0.1", "a1.1"]));
  });
});

function graphTrace(code: string, method: string, args: unknown[], at: number, options: GraphOptions, conv?: Conv[]): { trace: Trace; ret: unknown } {
  const [result] = runCases(code, method, [args], conv ?? args.map(() => "raw"));
  expect(result!.err).toBeNull();
  const id = "abcdefghijklmnopqrstuvwxy"[at]!;
  const pane: Pane = { id, title: options.name ?? "graph", model: parseGraph(args[at] as never, id, options) };
  return { trace: buildTrace(result!.stdout, [pane]), ret: result!.ret };
}

describe.skipIf(!PYTHON)("python graph tracer", () => {
  it("follows Kahn's algorithm with node pointers, the queue and indegrees", () => {
    const code = `from collections import defaultdict
class Solution:
    def canFinish(self, numCourses: int, prerequisites: List[List[int]]) -> bool:
        adj = defaultdict(list)
        indeg = [0] * numCourses
        for a, b in prerequisites:
            adj[b].append(a)
            indeg[a] += 1
        q = deque(i for i in range(numCourses) if indeg[i] == 0)
        taken = 0
        while q:
            course = q.popleft()
            taken += 1
            for nxt in adj[course]:
                indeg[nxt] -= 1
                if indeg[nxt] == 0:
                    q.append(nxt)
        return taken == numCourses
`;
    const { trace, ret } = graphTrace(code, "canFinish", [3, [[1, 0], [2, 1]]], 1, { name: "prerequisites", count: 3 });
    expect(ret).toBe(true);
    const built = trace.frames.findIndex((frame) => frame.notes.indeg?.b2 === "1");
    expect(trace.frames[built]).toMatchObject({ note: "indeg", notes: { indeg: { b0: "0", b1: "1", b2: "1" } } });
    expect(trace.frames.some((frame) => frame.pointers.course === "b1" && frame.pointers.nxt === "b2")).toBe(true);
    expect(trace.frames.some((frame) => frame.frontier.includes("b0"))).toBe(true);
    const later = trace.frames.filter((frame) => frame.pointers.course !== undefined);
    expect(later.every((frame) => frame.pointers.a === undefined && frame.pointers.b === undefined)).toBe(true);
    expect(trace.frames.at(-1)!.notes.indeg).toEqual({ b0: "0", b1: "0", b2: "0" });
  });

  it("reads the node out of Dijkstra heap entries and shows distances", () => {
    const code = `import heapq
from collections import defaultdict
class Solution:
    def networkDelayTime(self, times: List[List[int]], n: int, k: int) -> int:
        g = defaultdict(list)
        for u, v, w in times:
            g[u].append((v, w))
        dist = {}
        heap = [(0, k)]
        while heap:
            d, node = heapq.heappop(heap)
            if node in dist:
                continue
            dist[node] = d
            for nei, w in g[node]:
                if nei not in dist:
                    heapq.heappush(heap, (d + w, nei))
        return max(dist.values()) if len(dist) == n else -1
`;
    const { trace, ret } = graphTrace(code, "networkDelayTime", [[[2, 1, 1], [2, 3, 1], [3, 4, 1]], 4, 2], 0, { name: "times", count: 4 });
    expect(ret).toBe(2);
    expect(trace.frames.some((frame) => frame.frontier.includes("a1"))).toBe(true);
    expect(trace.frames.at(-1)!.notes.dist).toEqual({ a0: "1", a1: "0", a2: "1", a3: "2" });
  });

  it("refreshes notes after in-place edits, reassignments, and equal values of another type", () => {
    const code = `class Solution:
    def countComponents(self, n: int, edges: List[List[int]]) -> int:
        cost = [0] * n
        tag = {}
        for a, b in edges:
            cost[a] = 2
            tag[b] = "x"
        cost[0] = 2.0
        cost = [2.0] + cost[1:]
        cost[1] = 3
        cost = [0] * n
        tag[1] = "y"
        tag = dict(tag)
        del tag[1]
        tag[1.0] = "y"
        tag[1] = "z"
        tag = {1: "z"}
        cost[2] = 0.0
        return n
`;
    const [result] = runCases(code, "countComponents", [[3, [[0, 1], [2, 1]]]], ["raw", "raw"]);
    expect(result!.err).toBeNull();
    const ops = result!.stdout.split(/[ ,\n]/).filter((op) => op.startsWith("%"));
    expect(ops).toEqual([
      "%cost:$0=0",
      "%cost:$1=0",
      "%cost:$2=0",
      "%cost:$0=2",
      "%tag:$1=x",
      "%cost:$2=2",
      "%cost:$0=2.0",
      "%cost:$1=3",
      "%cost:$0=0",
      "%cost:$1=0",
      "%cost:$2=0",
      "%tag:$1=y",
      "%tag:$1=",
      "%tag:$1=z",
      "%cost:$2=0.0",
    ]);
  });

  it("tags Clone Graph nodes by object and leaves the copies alone", () => {
    const code = `class Solution:
    def cloneGraph(self, node: Optional['Node']) -> Optional['Node']:
        if not node:
            return None
        copies = {node: Node(node.val)}
        q = deque([node])
        while q:
            cur = q.popleft()
            for nei in cur.neighbors:
                if nei not in copies:
                    copies[nei] = Node(nei.val)
                    q.append(nei)
                copies[cur].neighbors.append(copies[nei])
        return copies[node]
`;
    const adj = [[2, 4], [1, 3], [2, 4], [1, 3]];
    const { trace, ret } = graphTrace(code, "cloneGraph", [adj], 0, { name: "node", type: "Optional['Node']" }, ["graph"]);
    expect(ret).toBe(1);
    expect(new Set(trace.frames.map((frame) => frame.pointers.cur).filter(Boolean))).toEqual(new Set(["a0", "a1", "a2", "a3"]));
    expect(trace.frames.some((frame) => frame.frontier.length >= 2)).toBe(true);
  });

  it("marks visited rooms from a seen set and the stack as the frontier", () => {
    const code = `class Solution:
    def canVisitAllRooms(self, rooms: List[List[int]]) -> bool:
        seen = {0}
        stack = [0]
        while stack:
            room = stack.pop()
            for key in rooms[room]:
                if key not in seen:
                    seen.add(key)
                    stack.append(key)
        return len(seen) == len(rooms)
`;
    const { trace, ret } = graphTrace(code, "canVisitAllRooms", [[[1, 3], [3, 0, 1], [2], [0]]], 0, { name: "rooms" });
    expect(ret).toBe(false);
    expect(trace.frames.at(-1)!.visited).toEqual(["a0", "a1", "a3"]);
    expect(trace.frames.some((frame) => frame.frontier.includes("a3"))).toBe(true);
  });

  it("keeps string nodes apart when their labels differ only by separators or after 12 characters", () => {
    const code = `from collections import defaultdict
class Solution:
    def findItinerary(self, tickets: List[List[str]]) -> List[str]:
        adj = defaultdict(list)
        for a, b in tickets:
            adj[a].append(b)
        node = tickets[0][0]
        route = [node]
        while adj[node]:
            node = adj[node].pop()
            route.append(node)
        return route
`;
    const labels = ["a b", "a_b", "a,b=c%20", "abcdefghijklX", "abcdefghijklY", "x\u{E000}0 y"];
    const tickets = labels.slice(1).map((label, i) => [labels[i]!, label]);
    const { trace, ret } = graphTrace(code, "findItinerary", [tickets], 0, { name: "tickets" });
    expect(ret).toEqual(labels);
    const visits = trace.frames.map((frame) => frame.pointers.node).filter((id, i, all) => id !== undefined && id !== all[i - 1]);
    expect(visits).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
  });
});

describe.skipIf(!PYTHON)("python grid tracer pairs", () => {
  it("ignores enumerate values and unpacked tuples the grid is never indexed with", () => {
    const code = `class Solution:
    def islandPerimeter(self, grid: List[List[int]]) -> int:
        p = 0
        for r, row in enumerate(grid):
            for c, v in enumerate(row):
                if v:
                    p += 4
                    if r and grid[r - 1][c]:
                        p -= 2
                    if c and grid[r][c - 1]:
                        p -= 2
        q, s = divmod(p, 3)
        return p
`;
    const { trace, ret } = gridTrace(code, "islandPerimeter", [[[0, 1], [1, 1]]]);
    expect(ret).toBe(8);
    const names = new Set(trace.frames.flatMap((frame) => Object.keys(frame.pointers)));
    expect([...names]).toEqual(["r,c"]);
  });

  it("traces writes on the grid each pair indexes", () => {
    const code = `class Solution:
    def countSubIslands(self, grid1: List[List[int]], grid2: List[List[int]]) -> int:
        m, n = len(grid2), len(grid2[0])
        def dfs(i, j):
            if not (0 <= i < m and 0 <= j < n) or grid2[i][j] == 0:
                return 1
            grid2[i][j] = 0
            res = grid1[i][j]
            for di, dj in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                res &= dfs(i + di, j + dj)
            return res
        return sum(dfs(i, j) for i in range(m) for j in range(n) if grid2[i][j])
`;
    const grid1 = [[1, 1], [0, 1]];
    const grid2 = [[1, 0], [0, 1]];
    const [result] = runCases(code, "countSubIslands", [[grid1, grid2]], ["raw", "raw"]);
    const panes: Pane[] = [
      { id: "a", title: "grid1", model: parseMatrix(grid1 as never, "grid1") },
      { id: "b", title: "grid2", model: parseMatrix(grid2 as never, "grid2") },
    ];
    const trace = buildTrace(result!.stdout, panes);
    expect(result!.ret).toBe(2);
    expect(trace.frames.at(-1)!.labels).toEqual({ "b0.0": "0", "b1.1": "0" });
    expect(trace.frames.flatMap((frame) => Object.values(frame.pointers)).every((id) => id.startsWith("b"))).toBe(true);
  });
});

function tracebackOf(code: string, call: string, instrument: boolean): Array<[string, number]> {
  const driver = `import traceback
try:
    ${call}
except Exception as e:
    print(json.dumps([[f.name, f.lineno] for f in traceback.extract_tb(e.__traceback__)]))
`;
  const file = join(dir, `tb-${Math.random().toString(36).slice(2)}.py`);
  writeFileSync(file, `${PRELUDE}\n${instrument ? instrumentPython(code) : code}\n${driver}`);
  const result = spawnSync("python3", [file], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as Array<[string, number]>;
}

describe.skipIf(!PYTHON)("python tracer lifecycle", () => {
  it("clears every pointer when the entry call returns", () => {
    const grid = [[2, 1, 1], [1, 1, 0], [0, 1, 1]];
    const oranges = gridTrace(ORANGES, "orangesRotting", [grid]);
    expect(oranges.ret).toBe(4);
    expect(oranges.trace.frames.some((frame) => frame.pointers["nr,nc"] !== undefined)).toBe(true);
    expect(oranges.trace.frames.at(-1)!.pointers).toEqual({});
    const kahn = `from collections import defaultdict
class Solution:
    def canFinish(self, numCourses: int, prerequisites: List[List[int]]) -> bool:
        indeg = [0] * numCourses
        for a, b in prerequisites:
            indeg[a] += 1
        for course in range(numCourses):
            indeg[course] += 0
        return True
`;
    const course = graphTrace(kahn, "canFinish", [3, [[1, 0], [2, 1]]], 1, { name: "prerequisites", count: 3 });
    expect(course.trace.frames.some((frame) => frame.pointers.course !== undefined)).toBe(true);
    expect(course.trace.frames.at(-1)!.pointers).toEqual({});
    const [pre] = runCases(PRE, "order", [[T]], ["tree"]);
    const tree = buildTrace(pre!.stdout, [treePane(T)]);
    expect(tree.frames.some((frame) => frame.pointers.root !== undefined)).toBe(true);
    expect(tree.frames.at(-1)!.pointers).toEqual({});
  });

  const recursions: Array<[string, string, unknown, Conv]> = [
    [
      "a nested tree walk",
      `class Solution:
    def depth(self, root: Optional[TreeNode], limit: int) -> int:
        best = [0]
        def dfs(n, d):
            best[0] = d
            dfs(n.left if n else None, d + 1)
        sys.setrecursionlimit(limit)
        try:
            dfs(root, 0)
        except RecursionError:
            pass
        sys.setrecursionlimit(1000)
        return best[0]
`,
      [1, 2, 3, 4],
      "tree",
    ],
    [
      "a recursive method",
      `class Solution:
    def depth(self, root: Optional[TreeNode], limit: int) -> int:
        self.best = 0
        sys.setrecursionlimit(limit)
        try:
            self.go(root, 0)
        except RecursionError:
            pass
        sys.setrecursionlimit(1000)
        return self.best

    def go(self, n, d):
        self.best = d
        self.go(n.left if n else None, d + 1)
`,
      [1, 2, 3, 4],
      "tree",
    ],
    [
      "a grid flood",
      `class Solution:
    def depth(self, grid: List[List[int]], limit: int) -> int:
        best = [0]
        def dfs(r, c, d):
            best[0] = d
            grid[r][c] = d % 3
            seen = {(r, c)}
            dfs(c, r, d + 1)
        sys.setrecursionlimit(limit)
        try:
            dfs(0, 1, 0)
        except RecursionError:
            pass
        sys.setrecursionlimit(1000)
        return best[0]
`,
      [[0, 1], [1, 0]],
      "raw",
    ],
  ];

  it.each(recursions)("hits RecursionError at the untraced depth in %s", (_name, code, input, conv) => {
    for (const limit of [120, 400]) {
      const [untraced] = runCases(code, "depth", [[input, limit]], [conv, "raw"], false);
      const [traced] = runCases(code, "depth", [[input, limit]], [conv, "raw"]);
      expect(traceLines(traced!.stdout)).toHaveLength(1);
      const gap = (untraced!.ret as number) - (traced!.ret as number);
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThanOrEqual(2);
    }
  });

  it("keeps the user's traceback and the driver's line numbers", () => {
    const code = `class Solution:
    def boom(self, root: Optional[TreeNode], n: int) -> int:
        def dfs(node):
            return 1 // node.val
        return self.go(root, n) if n else dfs(root)

    def go(self, root, n):
        return self.boom(root, n - 1)
`;
    const call = "Solution().boom(mk_tree([0, 1, 2]), 2)";
    const untraced = tracebackOf(code, call, false);
    const traced = tracebackOf(code, call, true);
    expect(untraced.map(([name]) => name)).toEqual(["<module>", "boom", "go", "boom", "go", "boom", "dfs"]);
    expect(traced.slice(1)).toEqual(untraced.slice(1));
    expect(traced[0]![0]).toBe("<module>");
    expect(traced[0]![1] - untraced[0]![1]).toBeGreaterThanOrEqual(0);
    expect(traced[0]![1] - untraced[0]![1]).toBeLessThanOrEqual(1);
  });
});

describe.skipIf(!PYTHON)("python tracer overhead", () => {
  const tokens = (result: CaseResult) => traceLines(result.stdout).flatMap((line) => line.split(" "));

  it("keeps per-line cost flat with a large local deque of nodes", () => {
    const code = `class Solution:
    def walk(self, root: Optional[TreeNode], n: int) -> int:
        nodes = deque([root] * n)
        seen = set(range(n))
        total = 0
        for i in range(2000):
            total += i
        return total
`;
    const traced = instrumentPython(code).replace("BUDGET = 0.25", "BUDGET = 60");
    expect(traced).toContain("BUDGET = 60");
    const results = runCases(traced, "walk", [1, 1000, 1, 1000, 1, 1000].map((n) => [[1, 2, 3], n]), ["tree", "raw"], false);
    for (const result of results) {
      expect(result.ret).toBe(1999000);
      expect(tokens(result)).toContain("&+0");
      expect(tokens(result)).not.toContain("~");
    }
    const fastest = (n: number) => Math.min(...results.filter((_, i) => i % 2 === n).map((result) => result.seconds));
    expect(fastest(1)).toBeLessThan(fastest(0) * 10);
  });

  it("halts tracing cleanly after the time budget", () => {
    const code = `class Solution:
    def walk(self, root: Optional[TreeNode]) -> int:
        cur = root
        for i in range(400):
            time.sleep(0.002)
            cur = cur.left if i % 2 else root
        return cur.val
`;
    const [result] = runCases(code, "walk", [[[1, 2, 3]]], ["tree"]);
    expect(result!.ret).toBe(2);
    expect(result!.clean).toBe(true);
    expect(tokens(result!).at(-1)).toBe("~");
  });

  it("stops tracing near a tight recursion limit and leaves the limit alone", () => {
    const code = `class Solution:
    def depth(self, root: Optional[TreeNode], limit: int) -> int:
        if not limit:
            return sys.getrecursionlimit()
        sys.setrecursionlimit(limit)
        def dfs(n):
            if not n:
                return 0
            return 1 + dfs(n.left)
        return dfs(root)
`;
    const skew = [0, ...Array.from({ length: 99 }, (_, i) => [i + 1, null]).flat()];
    const limits = Array.from({ length: 16 }, (_, i) => 100 + i);
    const raw = runCases(code, "depth", limits.map((limit) => [skew, limit]), ["tree", "raw"], false);
    const first = raw.findIndex((result) => result.ret === 100);
    expect(first).toBeGreaterThan(0);
    const limit = limits[first]!;
    const [traced, after] = runCases(code, "depth", [[skew, limit + 1], [[], 0]], ["tree", "raw"]);
    expect(traced!.err).toBeNull();
    expect(traced!.ret).toBe(100);
    expect(tokens(traced!).at(-1)).toBe("~");
    expect(after!.ret).toBe(limit + 1);
  });

  it("rescans a cached set whose members change at the same size", () => {
    const code = `class Solution:
    def swap(self, grid: List[List[int]]) -> int:
        seen = {(r, c) for r in range(5) for c in range(5) if r + c < 8}
        seen.remove((0, 0)); seen.add((4, 4))
        return len(seen)
`;
    const grid = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]);
    const { trace, ret } = gridTrace(code, "swap", [grid]);
    expect(ret).toBe(24);
    const last = trace.frames.at(-1)!.visited;
    expect(last).toContain("a4.4");
    expect(last).not.toContain("a0.0");
  });
});

describe.skipIf(!PYTHON)("python tracer containers and visited", () => {
  it("only dashes popped containers and shades node sets on trees", () => {
    const code = `class Solution:
    def levels(self, root: Optional[TreeNode]) -> int:
        res = []
        seen = set()
        q = deque([root])
        while q:
            level = []
            for _ in range(len(q)):
                node = q.popleft()
                seen.add(node)
                level.append(node)
                if node.left:
                    q.append(node.left)
                if node.right:
                    q.append(node.right)
            res.append(level)
        return len(res)
`;
    const [result] = runCases(code, "levels", [[T]], ["tree"]);
    const trace = buildTrace(result!.stdout, [treePane(T)]);
    expect(Math.max(...trace.frames.map((frame) => frame.frontier.length))).toBe(3);
    expect([...trace.frames.at(-1)!.visited].sort()).toEqual(["a0", "a1", "a2", "a3", "a4", "a6"]);
  });

  it("marks nodes visited when a pointer lands on them without reading val", () => {
    const depth = `class Solution:
    def maxDepth(self, root: Optional[TreeNode]) -> int:
        if not root:
            return 0
        return 1 + max(self.maxDepth(root.left), self.maxDepth(root.right))
`;
    const [tree] = runCases(depth, "maxDepth", [[T]], ["tree"]);
    expect(tree!.ret).toBe(3);
    expect([...buildTrace(tree!.stdout, [treePane(T)]).frames.at(-1)!.visited].sort()).toEqual(["a0", "a1", "a2", "a3", "a4", "a6"]);
    const [list] = runCases(REVERSE, "reverseList", [[[1, 2, 3]]], ["list"]);
    expect([...buildTrace(list!.stdout, [listPane([1, 2, 3])]).frames.at(-1)!.visited].sort()).toEqual(["a0", "a1", "a2"]);
  });

  it("clears visited graph nodes when a backtracking set drops them", () => {
    const code = `class Solution:
    def allPathsSourceTarget(self, graph: List[List[int]]) -> List[List[int]]:
        res = []
        onpath = set()
        def dfs(u, path):
            onpath.add(u)
            if u == len(graph) - 1:
                res.append(path[:])
            for v in graph[u]:
                dfs(v, path + [v])
            onpath.remove(u)
        dfs(0, [0])
        return res
`;
    const { trace, ret } = graphTrace(code, "allPathsSourceTarget", [[[1, 2], [3], [3], []]], 0, { name: "graph" });
    expect(ret).toEqual([[0, 1, 3], [0, 2, 3]]);
    expect(trace.frames.some((frame) => frame.visited.length === 3)).toBe(true);
    expect(trace.frames.some((frame) => frame.visited.includes("a2") && !frame.visited.includes("a1"))).toBe(true);
    expect(trace.frames.at(-1)!.visited).toEqual([]);
  });

  it("clears visited cells when backtracking unmarks and restores them", () => {
    const code = `class Solution:
    def exist(self, board: List[List[str]], word: str) -> bool:
        R, C = len(board), len(board[0])
        seen = set()
        def bt(r, c, k):
            if k == len(word):
                return True
            if r < 0 or c < 0 or r >= R or c >= C or (r, c) in seen or board[r][c] != word[k]:
                return False
            seen.add((r, c))
            tmp, board[r][c] = board[r][c], "#"
            found = bt(r + 1, c, k + 1) or bt(r, c + 1, k + 1)
            board[r][c] = tmp
            seen.discard((r, c))
            return found
        return bt(0, 0, 0)
`;
    const { trace, ret } = gridTrace(code, "exist", [[["A", "B"], ["C", "D"]], "ABD"]);
    expect(ret).toBe(true);
    expect(trace.frames.some((frame) => frame.visited.length === 3)).toBe(true);
    expect(trace.frames.at(-1)!.visited).toEqual([]);
  });

  it("reads the cell out of (d, r, c) deque entries and nested heap entries", () => {
    const bfs = `class Solution:
    def nearestExit(self, maze: List[List[str]], entrance: List[int]) -> int:
        R, C = len(maze), len(maze[0])
        sr, sc = entrance
        q = deque([(0, sr, sc)])
        maze[sr][sc] = "+"
        while q:
            d, r, c = q.popleft()
            for nr, nc in ((r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)):
                if 0 <= nr < R and 0 <= nc < C and maze[nr][nc] == ".":
                    if nr in (0, R - 1) or nc in (0, C - 1):
                        return d + 1
                    maze[nr][nc] = "+"
                    q.append((d + 1, nr, nc))
        return -1
`;
    const maze = [["+", "+", ".", "+"], [".", ".", ".", "+"], ["+", "+", "+", "."]];
    const { trace, ret } = gridTrace(bfs, "nearestExit", [maze, [1, 2]]);
    expect(ret).toBe(1);
    expect(trace.frames.find((frame) => frame.frontier.length > 0)!.frontier).toEqual(["a1.2"]);
    const heap = `import heapq
class Solution:
    def minimumEffortPath(self, heights: List[List[int]]) -> int:
        R, C = len(heights), len(heights[0])
        pq = [(0, (0, 0))]
        done = set()
        while pq:
            d, (r, c) = heapq.heappop(pq)
            if (r, c) in done:
                continue
            done.add((r, c))
            if (r, c) == (R - 1, C - 1):
                return d
            for nr, nc in ((r + 1, c), (r, c + 1)):
                if nr < R and nc < C:
                    heapq.heappush(pq, (max(d, abs(heights[nr][nc] - heights[r][c])), (nr, nc)))
        return 0
`;
    const nested = gridTrace(heap, "minimumEffortPath", [[[1, 2], [3, 8]]]);
    expect(nested.ret).toBe(5);
    expect([...new Set(nested.trace.frames.flatMap((frame) => frame.frontier))].sort()).toEqual(["a0.0", "a0.1", "a1.0", "a1.1"]);
  });

  it("does not dash result lists or static cell lists", () => {
    const transpose = `class Solution:
    def transpose(self, matrix: List[List[int]]) -> List[List[int]]:
        res = [[0] * len(matrix) for _ in range(len(matrix[0]))]
        for i in range(len(matrix)):
            for j in range(len(matrix[0])):
                res[j][i] = matrix[i][j]
        return res
`;
    const { trace } = gridTrace(transpose, "transpose", [[[1, 2, 3], [4, 5, 6]]]);
    expect(trace.frames.every((frame) => frame.frontier.length === 0)).toBe(true);
    expect(new Set(trace.frames.flatMap((frame) => Object.keys(frame.pointers)))).toEqual(new Set(["i,j"]));
    const empties = `class Solution:
    def fill(self, board: List[List[str]]) -> int:
        empties = [(r, c) for r in range(len(board)) for c in range(len(board[0])) if board[r][c] == "."]
        n = 0
        for r, c in empties:
            board[r][c] = "1"
            n += 1
        return n
`;
    const filled = gridTrace(empties, "fill", [[[".", "5"], ["3", "."]]]);
    expect(filled.ret).toBe(2);
    expect(filled.trace.frames.every((frame) => frame.frontier.length === 0)).toBe(true);
  });

  it("does not trace equal-length string lists as letter grids", () => {
    const code = `class Solution:
    def groupAnagrams(self, strs: List[str]) -> List[List[str]]:
        for i in range(len(strs)):
            strs[i] = "".join(sorted(strs[i]))
        return [strs]
`;
    const [result] = runCases(code, "groupAnagrams", [[["eat", "tea"]]], ["raw"]);
    expect(result!.ret).toEqual([["aet", "aet"]]);
    expect(traceLines(result!.stdout).join("\n")).not.toMatch(/\d\.\d=/);
  });

  it("does not plot pairs that only index a dp table on the input grid", () => {
    const code = `class Solution:
    def maximalSquare(self, matrix: List[List[str]]) -> int:
        m, n = len(matrix), len(matrix[0])
        dp = [[0] * (n + 1) for _ in range(m + 1)]
        best = 0
        for i in range(1, m + 1):
            for j in range(1, n + 1):
                if matrix[i - 1][j - 1] == "1":
                    dp[i][j] = min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]) + 1
                    best = max(best, dp[i][j])
        return best * best
`;
    const [result] = runCases(code, "maximalSquare", [[[["1", "1"], ["1", "1"]]]], ["raw"]);
    expect(result!.ret).toBe(4);
    expect(result!.stdout).not.toContain("@i:j");
  });

  it("shades the grid a seen set's pairs index", () => {
    const code = `class Solution:
    def countSubIslands(self, grid1: List[List[int]], grid2: List[List[int]]) -> int:
        m, n = len(grid2), len(grid2[0])
        seen = set()
        def dfs(r, c):
            if r < 0 or c < 0 or r >= m or c >= n or (r, c) in seen or grid2[r][c] == 0:
                return True
            seen.add((r, c))
            ok = grid1[r][c] == 1
            for nr, nc in ((r + 1, c), (r - 1, c), (r, c + 1), (r, c - 1)):
                ok = dfs(nr, nc) and ok
            return ok
        return sum(1 for r in range(m) for c in range(n) if grid2[r][c] and (r, c) not in seen and dfs(r, c))
`;
    const grid1 = [[1, 1], [0, 1]];
    const grid2 = [[1, 0], [0, 1]];
    const [result] = runCases(code, "countSubIslands", [[grid1, grid2]], ["raw", "raw"]);
    expect(result!.ret).toBe(2);
    const panes: Pane[] = [
      { id: "a", title: "grid1", model: parseMatrix(grid1 as never, "grid1") },
      { id: "b", title: "grid2", model: parseMatrix(grid2 as never, "grid2") },
    ];
    const trace = buildTrace(result!.stdout, panes);
    expect([...trace.frames.at(-1)!.visited].sort()).toEqual(["b0.0", "b1.1"]);
  });
});

describe.skipIf(!PYTHON)("python tracer grid limits", () => {
  it("traces grids larger than the node limit", () => {
    const rows = Array.from({ length: 12 }, () => Array.from({ length: 12 }, () => 0));
    const code = `class Solution:
    def mark(self, grid: List[List[int]]) -> None:
        grid[11][11] = 7
`;
    const { trace } = gridTrace(code, "mark", [rows]);
    expect(trace.frames.at(-1)!.labels["a11.11"]).toBe("7");
  });

  it("applies the final grid state after the trace is cut off", () => {
    const rows = [[1, 2], [3, 4]];
    const code = `class Solution:
    def paint(self, grid: List[List[int]]) -> None:
        n = 0
        for _ in range(3000):
            for r in range(len(grid)):
                for c in range(len(grid[0])):
                    n += grid[r][c]
        for r in range(len(grid)):
            for c in range(len(grid[0])):
                grid[r][c] = 9
`;
    const { trace } = gridTrace(code, "paint", [rows]);
    expect(trace.truncated).toBe(true);
    expect(cellsOf(rows, trace)).toEqual([["9", "9"], ["9", "9"]]);
  });
});

function runScript(code: string, driver: string): string {
  const file = join(dir, `script-${Math.random().toString(36).slice(2)}.py`);
  writeFileSync(file, `${PRELUDE}\n${instrumentPython(code)}\n${driver}`);
  const result = spawnSync("python3", [file], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout;
}

function reachable(frame: Trace["frames"][number], from: string): string[] {
  const out: string[] = [];
  const stack = [from];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    if (out.includes(id) || frame.topology.deleted.has(id)) continue;
    out.push(id);
    const links = frame.topology.links[id] ?? {};
    stack.push(...[links.left, links.right, links.next].flatMap((next) => next ?? []));
  }
  return out;
}

describe.skipIf(!PYTHON)("python tracer argument mapping and pointer hygiene", () => {
  it("keeps every node of a tree built inline from recursive calls", () => {
    const code = `class Solution:
    def clone(self, root: Optional[TreeNode]) -> Optional[TreeNode]:
        def f(n):
            return TreeNode(n.val, f(n.left), f(n.right)) if n else None
        return f(root)
`;
    const input = [1, 2, 3, 4, 5, 6, 7];
    const [result] = runCases(code, "clone", [[input]], ["tree"]);
    expect(result!.ret).toEqual(input);
    const last = buildTrace(result!.stdout, [treePane(input)]).frames.at(-1)!;
    const kept = reachable(last, last.current!);
    expect(kept).toHaveLength(7);
    expect(kept.every((id) => id.startsWith("z"))).toBe(true);
  });

  it("maps Intersection of Two Linked Lists arguments onto the listA and listB panes", () => {
    const code = `class Solution:
    def getIntersectionNode(self, headA: ListNode, headB: ListNode) -> Optional[ListNode]:
        a, b = headA, headB
        while a is not b:
            a = a.next if a else headB
            b = b.next if b else headA
        return a
`;
    const stdout = runScript(code, `
a = mk_list([4, 1, 8, 4, 5])
b = mk_list([5, 6, 1])
b.next.next.next = a.next.next
Solution().getIntersectionNode(a, b)
`);
    const panes = [listPane([4, 1, 8, 4, 5], "b", "listA"), listPane([5, 6, 1, 8, 4, 5], "c", "listB")];
    const trace = buildTrace(stdout, panes);
    expect(trace.frames[1]).toMatchObject({ current: "b0", pointers: { headA: "b0", headB: "c0" } });
    expect(trace.frames.some((frame) => frame.pointers.b === "c1")).toBe(true);
    const last = trace.frames.at(-1)!;
    expect(last.current).toBe("b2");
    expect(last.dimmed).not.toContain("b2");
  });

  it("finds the node Delete Node in a Linked List is given inside the head pane", () => {
    const code = `class Solution:
    def deleteNode(self, node):
        node.val = node.next.val
        node.next = node.next.next
`;
    const stdout = runScript(code, `
head = mk_list([4, 5, 1, 9])
Solution().deleteNode(head.next)
`);
    const frames = buildTrace(stdout, [listPane([4, 5, 1, 9])]).frames;
    const last = frames.at(-1)!;
    expect(last.labels.a1).toBe("1");
    expect(last.labels.a0).toBeUndefined();
    expect(reachable(last, "a0")).toEqual(["a0", "a1", "a3"]);
    expect(frames.at(-2)!.pointers.node).toBe("a1");
    expect(last.pointers).toEqual({});
    expect([...last.topology.deleted]).toEqual(["a2"]);
  });

  it("removes pointers once they become None and when the call returns", () => {
    const [reverse] = runCases(REVERSE, "reverseList", [[[1, 2, 3]]], ["list"]);
    const frames = buildTrace(reverse!.stdout, [listPane([1, 2, 3])]).frames;
    expect(frames.at(-2)!.pointers).toEqual({ head: "a0", prev: "a2" });
    expect(frames.at(-1)!.pointers).toEqual({});
    expect(frames.at(-1)!.current).toBe("a2");
    const code = `class Solution:
    def middleNode(self, head: Optional[ListNode]) -> Optional[ListNode]:
        def go(h):
            slow = fast = h
            while fast and fast.next:
                slow = slow.next
                fast = fast.next.next
            return slow
        return go(head)
`;
    const [middle] = runCases(code, "middleNode", [[[1, 2, 3, 4, 5]]], ["list"]);
    const end = buildTrace(middle!.stdout, [listPane([1, 2, 3, 4, 5])]).frames.at(-1)!;
    expect(end.pointers).toEqual({});
    expect(end.current).toBe("a2");
  });

  it("starts on the first structure argument", () => {
    const [result] = runCases(MERGE, "mergeTwoLists", [[[1, 2, 4], [1, 3, 4]]], ["list", "list"]);
    const trace = buildTrace(result!.stdout, [listPane([1, 2, 4], "a", "list1"), listPane([1, 3, 4], "b", "list2")]);
    expect(trace.frames[1]).toMatchObject({ current: "a0", pointers: { list1: "a0", list2: "b0" } });
  });

  it("hides a loop target on the for header until the loop rebinds it", () => {
    const code = `from collections import defaultdict
class Solution:
    def canFinish(self, numCourses: int, prerequisites: List[List[int]]) -> bool:
        adj = defaultdict(list)
        indeg = [0] * numCourses
        for a, b in prerequisites:
            adj[b].append(a)
            indeg[a] += 1
        q = deque(i for i in range(numCourses) if indeg[i] == 0)
        taken = 0
        while q:
            course = q.popleft()
            taken += 1
            for nxt in adj[course]:
                indeg[nxt] -= 1
                if indeg[nxt] == 0:
                    q.append(nxt)
        return taken == numCourses
`;
    const edges = [[1, 0], [2, 0], [3, 1], [3, 2]];
    const { trace } = graphTrace(code, "canFinish", [4, edges], 1, { name: "prerequisites", count: 4 });
    const adj: Record<string, string[]> = { b0: ["b1", "b2"], b1: ["b3"], b2: ["b3"], b3: [] };
    for (const frame of trace.frames) {
      const { course, nxt } = frame.pointers;
      if (course !== undefined && nxt !== undefined) expect(adj[course]).toContain(nxt);
    }
    expect(trace.frames.at(-1)!.pointers.nxt).toBeUndefined();
  });

  it("does not treat indices into parallel per-edge lists as nodes", () => {
    const code = `import heapq
from collections import defaultdict
class Solution:
    def maxProbability(self, n: int, edges: List[List[int]], succProb: List[float], start_node: int, end_node: int) -> float:
        graph = defaultdict(list)
        for i, (a, b) in enumerate(edges):
            graph[a].append((b, succProb[i]))
            graph[b].append((a, succProb[i]))
        best = [0.0] * n
        best[start_node] = 1.0
        heap = [(-1.0, start_node)]
        while heap:
            p, node = heapq.heappop(heap)
            for nei, w in graph[node]:
                if -p * w > best[nei]:
                    best[nei] = -p * w
                    heapq.heappush(heap, (p * w, nei))
        return best[end_node]
`;
    const edges = [[0, 1], [1, 2], [0, 2], [2, 3], [3, 4], [1, 4]];
    const { trace, ret } = graphTrace(code, "maxProbability", [5, edges, [0.5, 0.5, 0.2, 0.9, 0.9, 0.1], 0, 4], 1, { name: "edges", count: 5 });
    expect(ret).toBeCloseTo(0.2025);
    expect(trace.frames.some((frame) => frame.pointers.node !== undefined)).toBe(true);
    expect(trace.frames.every((frame) => frame.pointers.i === undefined)).toBe(true);
  });
});

describe.skipIf(!PYTHON)("python tracer data tracking", () => {
  it("traces a string grid named like a matrix but not other string lists", () => {
    const code = `class Solution:
    def count(self, grid: List[str]) -> int:
        m, n = len(grid), len(grid[0])
        q = deque([(0, 0)])
        seen = {(0, 0)}
        while q:
            r, c = q.popleft()
            for nr, nc in ((r + 1, c), (r, c + 1)):
                if nr < m and nc < n and grid[nr][nc] == "." and (nr, nc) not in seen:
                    seen.add((nr, nc))
                    q.append((nr, nc))
        return len(seen)
`;
    const grid = ["..#", ".#.", "..."];
    const [result] = runCases(code, "count", [[grid]], ["raw"]);
    expect(result!.ret).toBe(6);
    const trace = buildTrace(result!.stdout, [{ id: "a", title: "grid", model: parseMatrix(grid as never, "grid") }]);
    expect(moves(trace, "r,c")[0]).toBe("a0.0");
    expect([...trace.frames.at(-1)!.visited].sort()).toEqual(["a0.0", "a0.1", "a1.0", "a2.0", "a2.1", "a2.2"]);
    const words = runCases(code.replace(/grid/g, "words"), "count", [[grid]], ["raw"])[0]!;
    expect(words.stdout).toBe("");
  });

  it.each([
    ["a row copy", "g = [row[:] for row in grid]"],
    ["an alias", "g = grid"],
    ["a shallow copy", "g = grid.copy()"],
    ["a deep copy", "g = __import__('copy').deepcopy(grid)"],
  ])("points at cells of the input grid through %s", (_name, copy) => {
    const code = `class Solution:
    def numIslands(self, grid: List[List[str]]) -> int:
        ${copy}
        m, n = len(g), len(g[0])
        def dfs(r, c):
            if r < 0 or c < 0 or r >= m or c >= n or g[r][c] != "1":
                return
            g[r][c] = "0"
            dfs(r + 1, c); dfs(r - 1, c); dfs(r, c + 1); dfs(r, c - 1)
        cnt = 0
        for r in range(m):
            for c in range(n):
                if g[r][c] == "1":
                    cnt += 1
                    dfs(r, c)
        return cnt
`;
    const { trace, ret } = gridTrace(code, "numIslands", [[["1", "1", "0"], ["0", "1", "0"], ["0", "0", "1"]]]);
    expect(ret).toBe(2);
    expect(moves(trace, "r,c")).toEqual(expect.arrayContaining(["a0.0", "a0.1", "a1.1", "a2.2"]));
  });

  it("keeps a 30x30 boolean visited matrix within the time budget", () => {
    const code = `class Solution:
    def maxAreaOfIsland(self, grid: List[List[int]]) -> int:
        m, n = len(grid), len(grid[0])
        seen = [[False] * n for _ in range(m)]
        def dfs(r, c):
            if r < 0 or c < 0 or r >= m or c >= n or seen[r][c] or grid[r][c] == 0:
                return 0
            seen[r][c] = True
            return 1 + dfs(r + 1, c) + dfs(r - 1, c) + dfs(r, c + 1) + dfs(r, c - 1)
        best = 0
        for r in range(m):
            for c in range(n):
                best = max(best, dfs(r, c))
        return best
`;
    const grid = Array.from({ length: 30 }, (_, r) => Array.from({ length: 30 }, (_, c) => ((r * 7 + c * 13) % 5 < 3 ? 1 : 0)));
    const traced = instrumentPython(code).replace("BUDGET = 0.25", "BUDGET = 60");
    const [result] = runCases(traced, "maxAreaOfIsland", [[grid]], ["raw"], false);
    expect(result!.cpu).toBeLessThan(0.25);
    const trace = buildTrace(result!.stdout, [gridPane(grid)]);
    expect(trace.truncated).toBe(false);
    const ones = grid.flatMap((row, r) => row.flatMap((v, c) => (v ? [`a${r}.${c}`] : [])));
    expect([...trace.frames.at(-1)!.visited].sort()).toEqual(ones.sort());
  });

  const NARY = `class Node:
    def __init__(self, val=None, children=None):
        self.val = val
        self.children = children
def mk(arr):
    root = Node(arr[0], [])
    q = deque([root]); i = 2
    while q and i < len(arr):
        p = q.popleft()
        while i < len(arr) and arr[i] is not None:
            c = Node(arr[i], []); p.children.append(c); q.append(c); i += 1
        i += 1
    return root
class Solution:
    def change(self, root: 'Node') -> 'Node':
`;

  it.each([
    ["a swap through an alias", "        a = root.children\n        a[0], a[1] = a[1], a[0]", ["a2", "a1", "a3"]],
    ["a pop through an alias", "        ch = root.children\n        ch.pop()", ["a1", "a2"]],
    ["an in-place swap", "        root.children[0], root.children[1] = root.children[1], root.children[0]", ["a2", "a1", "a3"]],
  ])("shows N-ary children changed by %s", (_name, body, children) => {
    const input = [1, null, 3, 2, 4, null, 5, 6];
    const stdout = runScript(`${NARY}${body}\n        y = 1\n        return root\n`, "Solution().change(mk(" + JSON.stringify(input).replace(/null/g, "None") + "))\n");
    const trace = buildTrace(stdout, [{ id: "a", title: "root", model: parseNaryTree(input, "root", "a") }]);
    expect(trace.frames.at(-1)!.topology.links.a0?.children).toEqual(children);
  });

  it("never deletes nodes a builder holds only on the call stack", () => {
    const code = `class Solution:
    def sortedArrayToBST(self, nums: List[int]) -> Optional[TreeNode]:
        def go(lo, hi):
            if lo > hi:
                return None
            m = (lo + hi) // 2
            return TreeNode(nums[m], go(lo, m - 1), go(m + 1, hi))
        return go(0, len(nums) - 1)
`;
    const [result] = runCases(code, "sortedArrayToBST", [[[1, 2, 3, 4, 5, 6, 7]]], ["raw"]);
    expect(result!.ret).toEqual([4, 2, 6, 1, 3, 5, 7]);
    const ops = traceLines(result!.stdout).join(" ");
    expect(ops).toContain("^z");
    expect(ops).not.toMatch(/!z/);
  });
});
