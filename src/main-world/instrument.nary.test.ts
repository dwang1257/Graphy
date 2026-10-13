import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { parseNaryTree } from "../core/parse/naryTree.js";
import { buildTrace, type Trace } from "../core/trace.js";
import { traceLines } from "../core/traceWire.js";
import { instrumentPython } from "./instrument.js";

function hasPython(): boolean {
  try {
    return execFileSync("python3", ["-c", "import sys; print(sys.version_info >= (3, 11))"], { encoding: "utf8" }).trim() === "True";
  } catch {
    return false;
  }
}

const PYTHON = hasPython();
const dir = mkdtempSync(join(tmpdir(), "graphy-nary-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const PRELUDE = `import json
from collections import deque
from typing import List, Optional

class Node:
    def __init__(self, val: Optional[int] = None, children: Optional[List['Node']] = None):
        self.val = val
        self.children = children

def mk(arr):
    if not arr:
        return None
    root = Node(arr[0], [])
    q = deque([root])
    i = 2
    while q and i < len(arr):
        p = q.popleft()
        while i < len(arr) and arr[i] is not None:
            c = Node(arr[i], [])
            p.children.append(c)
            q.append(c)
            i += 1
        i += 1
    return root
`;

const INPUT = [1, null, 3, 2, 4, null, 5, 6];

function run(code: string, call: string): { wire: string; out: string } {
  const file = join(dir, `case-${Math.random().toString(36).slice(2)}.py`);
  const driver = `ARR = json.loads(${JSON.stringify(JSON.stringify(INPUT))})\nout = ${call}\nprint(json.dumps(out if not isinstance(out, Node) else [out.val, [c.val for c in out.children or ()]]))\nprint(json.dumps("val" in Node.__dict__ or "__setattr__" in Node.__dict__))`;
  writeFileSync(file, `${PRELUDE}\n${instrumentPython(code)}\n${driver}`);
  const result = spawnSync("python3", [file], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  const lines = result.stdout.trim().split("\n");
  expect(lines.at(-1)).toBe("false");
  return { wire: traceLines(result.stdout)[0] ?? "", out: lines.at(-2) ?? "" };
}

function trace(wire: string): Trace {
  return buildTrace(wire, [{ id: "a", title: "root", model: parseNaryTree(INPUT, "root", "a") }]);
}

describe.skipIf(!PYTHON)("N-ary tracing", () => {
  it("moves pointers, visits and the queue frontier over children lists", () => {
    const { wire, out } = run(`class Solution:
    def levelOrder(self, root: 'Node') -> List[List[int]]:
        out, q = [], deque([root])
        while q:
            level = []
            for _ in range(len(q)):
                node = q.popleft()
                level.append(node.val)
                for child in node.children:
                    q.append(child)
            out.append(level)
        return out`, "Solution().levelOrder(mk(ARR))");

    expect(out).toBe("[[1], [3, 2, 4], [5, 6]]");
    expect(wire).toContain(":n=root");
    const frames = trace(wire).frames;
    expect(frames.some((frame) => frame.frontier.join() === "a1,a2,a3")).toBe(true);
    expect(frames.some((frame) => frame.pointers.child === "a5")).toBe(true);
    expect(frames.at(-1)?.visited).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
    expect(frames.at(-1)?.layoutKey).toBe(frames[0]?.layoutKey);
  });

  it("links a clone as children are appended and returns it", () => {
    const { wire, out } = run(`class Solution:
    def cloneTree(self, root: 'Node') -> 'Node':
        if not root:
            return None
        copy = Node(root.val)
        copy.children = []
        for child in root.children:
            copy.children.append(self.cloneTree(child))
        return copy`, "Solution().cloneTree(mk(ARR))");

    expect(out).toBe("[1, [3, 2, 4]]");
    expect(wire).toContain("z1*z2|z3");
    expect(wire).not.toContain("*-");
    const last = trace(wire).frames.at(-1)!;
    expect(last.current).toBe("z0");
    expect(last.topology.links.z0).toEqual({ children: ["z1", "z4", "z5"] });
    expect(last.dimmed).toEqual(["a0", "a1", "a2", "a3", "a4", "a5"]);
  });

  it("sees in-place reordering of input children without any new nodes", () => {
    const { wire } = run(`class Solution:
    def mirror(self, root: 'Node') -> 'Node':
        stack = [root]
        while stack:
            node = stack.pop()
            node.children.reverse()
            stack.extend(node.children)
        return root`, "Solution().mirror(mk(ARR))");

    expect(wire).toContain("0*3|2|1");
    expect(wire).toContain("1*5|4");
    expect(trace(wire).frames.at(-1)?.topology.links.a1).toEqual({ children: ["a5", "a4"] });
  });

  it("sees children built in a constructor, popped in place or replaced", () => {
    const { wire } = run(`class Solution:
    def prune(self, root: 'Node') -> 'Node':
        root.children.pop()
        root.children[0].children = []
        root.children.insert(0, Node(9, [Node(8)]))
        return root`, "Solution().prune(mk(ARR))");

    expect(wire).toContain(" @root=0,0 0*1|2,!3 1*-,!4,!5 +nz0=8 +nz1=9,z1*z0 0*z1|1|2 @root=-,^0");
    const last = trace(wire).frames.at(-1)!;
    expect(last.topology.links.a0).toEqual({ children: ["z1", "a1", "a2"] });
    expect([...last.topology.deleted].sort()).toEqual(["a3", "a4", "a5"]);
  });
});
