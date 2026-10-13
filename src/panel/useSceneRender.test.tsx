import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseBinaryTree } from "../core/parse/binaryTree.js";
import { buildTrace, type Trace } from "../core/trace.js";
import { TRACE_SENTINEL } from "../core/traceWire.js";
import type { Pane } from "../core/types.js";
import { DEFAULT_SETTINGS, type Layout } from "../settings/schema.js";
import { SvgCache, useSceneRender, type SceneRender } from "./useSceneRender.js";

const pending: Array<{ dot: string; resolve: (svg: string) => void }> = [];

vi.mock("./graphviz.js", () => ({
  layout: (dot: string) => dot.includes("FAIL")
    ? Promise.reject(new Error("syntax error"))
    : new Promise<string>((resolve) => pending.push({ dot, resolve })),
}));

const layout = DEFAULT_SETTINGS.layout;
const panes: Pane[] = [{ id: "a", title: "root", model: parseBinaryTree([1, 2, 3], "root", "a") }];
const trace: Trace = buildTrace(
  `${TRACE_SENTINEL}0 0 +tz0=9 1<z0 1<- 2<1 2<z0 0<-`,
  panes,
);

let dom: Window;
let container: HTMLDivElement;
let latest: SceneRender | undefined;

function Probe(props: { frameIndex: number; layout: Layout; panes: Pane[] }) {
  latest = useSceneRender({
    panes: props.panes,
    trace,
    frameIndex: props.frameIndex,
    layout: props.layout,
    enabled: true,
  });
  return null;
}

async function show(frameIndex: number, nextLayout: Layout = layout, nextPanes: Pane[] = panes): Promise<void> {
  await act(async () => {
    render(<Probe frameIndex={frameIndex} layout={nextLayout} panes={nextPanes} />, container);
  });
}

async function finish(index = 0): Promise<string> {
  const job = pending.splice(index, 1)[0]!;
  const svg = `svg:${pending.length}:${job.dot.length}:${Math.random()}`;
  await act(async () => {
    job.resolve(svg);
    await Promise.resolve();
  });
  return svg;
}

async function settleBase(): Promise<string> {
  const index = pending.findIndex((job) => job.dot === latest!.baseDot);
  expect(index).toBeGreaterThanOrEqual(0);
  return finish(index);
}

beforeEach(() => {
  vi.useFakeTimers();
  dom = new Window();
  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  });
  vi.stubGlobal("document", dom.document);
  container = document.createElement("div") as unknown as HTMLDivElement;
  pending.length = 0;
  latest = undefined;
});

afterEach(() => {
  render(null, container);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SvgCache", () => {
  it("evicts the least recently used layout past the limit", () => {
    const cache = new SvgCache(32);
    for (let i = 0; i < 32; i += 1) cache.set(`k${i}`, `s${i}`);
    cache.get("k0");
    cache.set("k32", "s32");
    expect(cache.size).toBe(32);
    expect(cache.has("k0")).toBe(true);
    expect(cache.has("k1")).toBe(false);
  });
});

describe("useSceneRender", () => {
  it("lays out the base scene asynchronously", async () => {
    await show(0);
    expect(latest!.baseDot).toContain("digraph");
    expect(latest!.svg).toBe("");
    expect(latest!.error).toBeNull();
    expect(latest!.renderedBaseDot).toBe("");
    expect(pending.map((job) => job.dot)).toEqual([latest!.baseDot]);
    const base = await settleBase();
    expect(latest!.svg).toBe(base);
    expect(latest!.renderedBaseDot).toBe(latest!.baseDot);
  });

  it("holds the previous svg while a new layout is pending and never re-lays out an identical one", async () => {
    await show(0);
    const first = await settleBase();
    const firstDot = latest!.baseDot;
    await show(0, { ...layout });
    expect(pending.filter((job) => job.dot === firstDot)).toHaveLength(0);
    await show(0, { ...layout, nodeShape: "square" });
    expect(latest!.baseDot).not.toBe(firstDot);
    expect(latest!.svg).toBe(first);
    expect(latest!.renderedBaseDot).toBe(firstDot);
    const second = await settleBase();
    expect(latest!.svg).toBe(second);
    expect(latest!.renderedBaseDot).toBe(latest!.baseDot);
  });

  it("drops a stale base layout when the scene changes back", async () => {
    await show(0);
    const first = await settleBase();
    await show(0, { ...layout, nodeShape: "square" });
    const square = pending.findIndex((job) => job.dot === latest!.baseDot);
    await show(0);
    expect(latest!.svg).toBe(first);
    expect(latest!.renderedBaseDot).toBe(latest!.baseDot);
    expect(pending.filter((job) => job.dot === latest!.baseDot)).toHaveLength(0);
    await finish(square);
    expect(latest!.svg).toBe(first);
  });

  it("reports layout errors for the current scene", async () => {
    await show(0, layout, [{ id: "a", title: "root", model: parseBinaryTree(["FAIL"], "root", "a") }]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(latest!.svg).toBe("");
    expect(latest!.error).toBe("syntax error");
    await show(0);
    expect(latest!.error).toBeNull();
    await settleBase();
    expect(latest!.svg).not.toBe("");
  });

  it("renders the active layout first, then prefetches upcoming ones, holding the previous svg meanwhile", async () => {
    expect(new Set(trace.frames.map((frame) => frame.layoutKey)).size).toBeGreaterThan(4);
    await show(0);
    const base = await settleBase();
    const firstKeys = trace.frames.map((frame) => frame.layoutKey);
    await show(2);
    expect(latest!.svg).toBe(base);
    expect(pending).toHaveLength(1);
    const active = await finish();
    expect(latest!.svg).toBe(active);
    expect(latest!.morphFromSvg).toBeNull();
    const upcoming = new Set(firstKeys.slice(3)).size;
    expect(upcoming).toBeGreaterThan(0);
    for (let i = 0; i < Math.min(3, upcoming); i += 1) {
      expect(pending).toHaveLength(1);
      await finish();
    }
    expect(pending).toHaveLength(0);
  });

  it("offers a morph source only when stepping forward by one frame", async () => {
    await show(0);
    const base = await settleBase();
    await show(1);
    expect(latest!.morphFromSvg).toBeNull();
    await show(2);
    const next = await finish();
    expect(latest!.svg).toBe(next);
    expect(latest!.morphFromSvg).toBe(base);
    while (pending.length > 0) await finish();
    await show(3);
    expect(latest!.morphFromSvg).toBe(next);
    await show(1);
    expect(latest!.morphFromSvg).toBeNull();
  });
});
