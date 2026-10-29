import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseBinaryTree } from "../core/parse/binaryTree.js";
import { buildTrace, EMPTY_TRACE, type Trace } from "../core/trace.js";
import { TRACE_SENTINEL } from "../core/traceWire.js";
import type { Pane } from "../core/types.js";
import { DEFAULT_SETTINGS, type Layout } from "../settings/schema.js";
import { planLayouts } from "../core/layoutPlan.js";
import { DrawingCache, MAX_CACHED_DRAWINGS, useSceneLayout, type SceneLayout } from "./useSceneLayout.js";

const pending: Array<{ dot: string; format: string; resolve: (output: string) => void; reject: (cause: Error) => void }> = [];

vi.mock("./graphviz.js", () => ({
  SUPERSEDED_MESSAGE: "superseded",
  layout: (dot: string, format: string) => new Promise<string>((resolve, reject) => pending.push({ dot, format, resolve, reject })),
}));

const layout = DEFAULT_SETTINGS.layout;
const panes: Pane[] = [{ id: "a", title: "root", model: parseBinaryTree([1, 2, 3], "root", "a") }];
const grow = buildTrace(`${TRACE_SENTINEL}0 0 +tz0=9 1<z0 @p=z0`, panes);
const swap = buildTrace(`${TRACE_SENTINEL}0 0 0<2,0>1 @p=1`, panes);
const bigPanes: Pane[] = [{ id: "a", title: "root", model: parseBinaryTree(Array.from({ length: 100 }, (_, i) => i + 1), "root", "a") }];
const parents = Array.from({ length: 49 }, (_, i) => i);
const swaps = [
  ...parents.map((i) => `${i}<${2 * i + 2},${i}>${2 * i + 1}`),
  ...parents.map((i) => `${i}<${2 * i + 1},${i}>${2 * i + 2}`),
];
const churn = buildTrace(`${TRACE_SENTINEL}0 ${swaps.join(" ")}`, bigPanes);

let dom: Window;
let container: HTMLDivElement;
let latest: SceneLayout;

function Probe(props: { panes: Pane[]; trace: Trace; frameIndex: number; layout: Layout }) {
  latest = useSceneLayout({ panes: props.panes, trace: props.trace, frameIndex: props.frameIndex, layout: props.layout, enabled: true });
  return null;
}

async function show(trace: Trace, frameIndex: number, nextLayout: Layout = layout, nextPanes: Pane[] = trace === churn ? bigPanes : panes): Promise<void> {
  await act(async () => {
    render(<Probe panes={nextPanes} trace={trace} frameIndex={frameIndex} layout={nextLayout} />, container);
  });
}

async function drain(limit: number): Promise<number> {
  let count = 0;
  while (pending.length > 0 && count < limit) {
    await finish();
    count += 1;
  }
  return count;
}

async function finish(): Promise<void> {
  const job = pending.shift()!;
  await act(async () => {
    job.resolve(JSON.stringify({ bb: `0,0,${job.dot.length},10`, objects: [] }));
    await Promise.resolve();
  });
}

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("document", dom.document);
  container = document.createElement("div") as unknown as HTMLDivElement;
  pending.length = 0;
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

describe("useSceneLayout", () => {
  it("lays a static case out once as json and draws everything", async () => {
    await show(EMPTY_TRACE, 0);
    expect(pending.map((job) => job.format)).toEqual(["json"]);
    expect(latest.drawing).toBeNull();
    await finish();
    expect(latest.drawing).not.toBeNull();
    expect(latest.visibility).toBeNull();
    expect(latest.renderedDot).toBe(latest.dot);
    expect(pending).toHaveLength(0);
  });

  it("lays a growing trace out once and then only changes what each frame shows", async () => {
    await show(grow, 0);
    await finish();
    expect(pending).toHaveLength(0);
    const drawing = latest.drawing;
    for (let index = 0; index < grow.frames.length; index += 1) {
      await show(grow, index);
      expect(latest.drawing).toBe(drawing);
      expect(latest.frame).toBe(grow.frames[index]);
    }
    expect(pending).toHaveLength(0);
    await show(grow, 0);
    expect(latest.visibility?.view.nodes.has("z0")).toBe(false);
    await show(grow, 2);
    expect(latest.visibility?.view.nodes.has("z0")).toBe(true);
    expect(latest.visibility?.view.edges.has("s:a1>z0")).toBe(false);
    await show(grow, 3);
    expect(latest.visibility?.view.edges.has("s:a1>z0")).toBe(true);
  });

  it("lays out every segment up front, the requested one first, and never shows a frame on the wrong layout", async () => {
    expect(swap.frames).toHaveLength(4);
    await show(swap, 0);
    expect(pending).toHaveLength(1);
    await finish();
    expect(pending).toHaveLength(1);
    const first = latest.drawing;
    expect(latest.isReady(1)).toBe(true);
    expect(latest.isReady(2)).toBe(false);

    await show(swap, 2);
    expect(latest.drawing).toBe(first);
    expect(latest.frame).toBe(swap.frames[0]);
    await finish();
    expect(latest.drawing).not.toBe(first);
    expect(latest.frame).toBe(swap.frames[2]);
    expect(latest.isReady(3)).toBe(true);
    expect(pending).toHaveLength(0);
  });

  it("stops laying out when a trace has more segments than the drawing cache holds", async () => {
    const segments = planLayouts(churn.frames.map((frame) => frame.topology)).segments.length;
    expect(segments).toBeGreaterThan(MAX_CACHED_DRAWINGS);
    await show(churn, 0);
    const count = await drain(segments * 3);
    expect(pending).toHaveLength(0);
    expect(count).toBeLessThan(MAX_CACHED_DRAWINGS);
    expect(latest.frame).toBe(churn.frames[0]);
  });

  it("lays out whichever segment the user scrubs to once prefetching has stopped", async () => {
    await show(churn, 0);
    await drain(MAX_CACHED_DRAWINGS * 4);
    for (const index of [churn.frames.length - 1, 50, 10, 0, 75]) {
      await show(churn, index);
      await drain(MAX_CACHED_DRAWINGS);
      expect(pending).toHaveLength(0);
      expect(latest.frame).toBe(churn.frames[index]);
      expect(latest.isReady(index)).toBe(true);
    }
    for (let index = 0; index < churn.frames.length; index += 1) {
      await show(churn, index);
      await drain(MAX_CACHED_DRAWINGS);
      expect(latest.frame).toBe(churn.frames[index]);
    }
    expect(pending).toHaveLength(0);
  });

  it("drops other cases' trace layouts but keeps their first drawing for instant switching back", async () => {
    await show(churn, 0);
    await drain(MAX_CACHED_DRAWINGS);
    const first = latest.drawing;
    expect(latest.isReady(1)).toBe(true);
    await show(grow, 0);
    await drain(MAX_CACHED_DRAWINGS);
    await show(churn, 0);
    expect(latest.drawing).toBe(first);
    expect(latest.frame).toBe(churn.frames[0]);
    expect(latest.isReady(1)).toBe(false);
  });

  it("keeps trace layouts when the same case is rebuilt with new panes", async () => {
    await show(swap, 0);
    await drain(MAX_CACHED_DRAWINGS);
    expect(latest.isReady(1)).toBe(true);
    const rebuilt: Pane[] = [{ id: "a", title: "root", model: parseBinaryTree([1, 2, 3], "root", "a") }];
    await show(buildTrace(`${TRACE_SENTINEL}0 0 0<2,0>1 @p=1`, rebuilt), 1, layout, rebuilt);
    expect(pending).toHaveLength(0);
    expect(latest.isReady(1)).toBe(true);
  });

  it("reports a failed layout instead of drawing a stale one", async () => {
    await show(EMPTY_TRACE, 0);
    const job = pending.shift()!;
    await act(async () => {
      job.reject(new Error("This graph took too long to lay out."));
      await Promise.resolve();
    });
    expect(latest.error).toBe("This graph took too long to lay out.");
    expect(latest.drawing).toBeNull();
  });

  it("relays out when a setting changes the drawing", async () => {
    await show(EMPTY_TRACE, 0);
    await finish();
    await show(EMPTY_TRACE, 0, { ...layout, nodeShape: "square" });
    expect(pending).toHaveLength(1);
    expect(pending[0]!.dot).toContain('shape="square"');
  });
});

describe("DrawingCache", () => {
  it("keeps the most recently used drawings", () => {
    const cache = new DrawingCache(2);
    cache.set("a", { error: "a" });
    cache.set("b", { error: "b" });
    cache.set("c", { error: "c" });
    expect([cache.get("a"), cache.get("b"), cache.size]).toEqual([undefined, { error: "b" }, 2]);
  });
});
