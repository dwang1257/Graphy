import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { buildTrace, type TraceFrame } from "../core/trace.js";
import { parseRandomList } from "../core/parse/randomList.js";
import type { Pane } from "../core/types.js";
import { instrumentPython } from "./instrument.js";

function hasPython(): boolean {
  try {
    return execFileSync("python3", ["-c", "import sys; print(sys.version_info >= (3, 11))"], { encoding: "utf8" }).trim() === "True";
  } catch {
    return false;
  }
}

const dir = mkdtempSync(join(tmpdir(), "graphy-random-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const NODE = `from typing import Optional

class Node:
    def __init__(self, x: int, next: 'Node' = None, random: 'Node' = None):
        self.val = int(x)
        self.next = next
        self.random = random
`;

const HASHMAP = `class Solution:
    def copyRandomList(self, head: 'Optional[Node]') -> 'Optional[Node]':
        if not head:
            return None
        copies = {}
        cur = head
        while cur:
            copies[cur] = Node(cur.val)
            cur = cur.next
        cur = head
        while cur:
            copies[cur].next = copies.get(cur.next)
            copies[cur].random = copies.get(cur.random)
            cur = cur.next
        return copies[head]
`;

const INTERLEAVE = `class Solution:
    def copyRandomList(self, head: 'Optional[Node]') -> 'Optional[Node]':
        if not head:
            return None
        cur = head
        while cur:
            cur.next = Node(cur.val, cur.next)
            cur = cur.next.next
        cur = head
        while cur:
            if cur.random:
                cur.next.random = cur.random.next
            cur = cur.next.next
        cur = head
        copy = head.next
        while cur:
            clone = cur.next
            cur.next = clone.next
            clone.next = clone.next.next if clone.next else None
            cur = cur.next
        return copy
`;

const DRIVER = `
import json, sys
pairs = json.loads(sys.argv[1])
nodes = [Node(v) for v, _ in pairs]
for i, (_, r) in enumerate(pairs):
    nodes[i].next = nodes[i + 1] if i + 1 < len(nodes) else None
    nodes[i].random = nodes[r] if r is not None else None
Solution().copyRandomList(nodes[0] if nodes else None)
`;

const PAIRS = [[7, null], [13, 0], [11, 4], [10, 2], [1, 0]];

function trace(solution: string, pairs: Array<[number, number | null]> = PAIRS as Array<[number, number | null]>): TraceFrame[] {
  const file = join(dir, `case-${Math.random().toString(36).slice(2)}.py`);
  writeFileSync(file, `${NODE}\n${instrumentPython(solution)}\n${DRIVER}`);
  const result = spawnSync("python3", [file, JSON.stringify(pairs)], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr);
  const pane: Pane = { id: "a", title: "head", model: parseRandomList(pairs, "head", "a") };
  return buildTrace(result.stdout, [pane]).frames;
}

function chain(frame: TraceFrame, head: string): string[] {
  const out: string[] = [];
  for (let id: string | undefined = head; id && out.length < 20; id = frame.topology.links[id]?.next) out.push(id);
  return out;
}

function randoms(frame: TraceFrame, ids: readonly string[]): Array<string | undefined> {
  return ids.map((id) => frame.topology.links[id]?.random);
}

describe.skipIf(!hasPython())("python random pointer tracer", () => {
  it("shows the hashmap copy building, linking and returning a deep copy", () => {
    const frames = trace(HASHMAP);
    const last = frames.at(-1)!;
    expect(chain(last, "z0")).toEqual(["z0", "z1", "z2", "z3", "z4"]);
    expect(randoms(last, ["z0", "z1", "z2", "z3", "z4"])).toEqual([undefined, "z0", "z4", "z2", "z0"]);
    expect(randoms(last, ["a0", "a1", "a2", "a3", "a4"])).toEqual([undefined, "a0", "a4", "a2", "a0"]);
    expect(last.dimmed).toEqual(["a0", "a1", "a2", "a3", "a4"]);
    expect(frames.some((frame) => frame.topology.nodes.z4 && !frame.topology.links.z0?.next)).toBe(true);
  });

  it("shows the interleaved copies, their random links and the detach", () => {
    const frames = trace(INTERLEAVE);
    const woven = frames.find((frame) => chain(frame, "a0").length === 10)!;
    expect(chain(woven, "a0")).toEqual(["a0", "z0", "a1", "z1", "a2", "z2", "a3", "z3", "a4", "z4"]);
    const linked = frames.find((frame) => frame.topology.links.z4?.random === "z0")!;
    expect(chain(linked, "a0")).toHaveLength(10);
    const last = frames.at(-1)!;
    expect(chain(last, "a0")).toEqual(["a0", "a1", "a2", "a3", "a4"]);
    expect(chain(last, "z0")).toEqual(["z0", "z1", "z2", "z3", "z4"]);
    expect(randoms(last, ["z0", "z1", "z2", "z3", "z4"])).toEqual([undefined, "z0", "z4", "z2", "z0"]);
    expect(frames.at(-2)!.pointers.copy).toBe("z0");
    expect(last.pointers).toEqual({});
    expect(last.dimmed).toEqual(["a0", "a1", "a2", "a3", "a4"]);
  });

  it("copies self random links", () => {
    const last = trace(INTERLEAVE, [[1, 1], [2, 1]]).at(-1)!;
    expect(randoms(last, ["z0", "z1"])).toEqual(["z1", "z1"]);
  });
});
