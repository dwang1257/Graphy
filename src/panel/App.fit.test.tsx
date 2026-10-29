import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TraceFrame } from "../core/trace.js";
import { TRACE_SENTINEL } from "../core/traceWire.js";
import { DEFAULT_SETTINGS } from "../settings/schema.js";
import { PANEL_CHANNEL, type Snapshot } from "../shared/protocol.js";

const seen = vi.hoisted(() => ({
  views: [] as Array<{ fitKey: string; traceFrame: TraceFrame | null }>,
  players: [] as Array<{ frames: readonly TraceFrame[]; index: number; onIndexChange: (index: number) => void }>,
}));

vi.mock("./graphviz.js", () => ({
  layout: (dot: string) => Promise.resolve(JSON.stringify({ bb: `0,0,${dot.length},10`, objects: [] })),
}));

vi.mock("./parentOrigin.js", () => ({
  detectParentOrigin: () => null,
  isAllowedParentOrigin: () => true,
}));

vi.mock("./imageUpload.js", () => ({
  compactSettingsImages: (settings: unknown) => Promise.resolve(settings),
}));

vi.mock("../settings/storage.js", () => ({
  loadSettings: () => Promise.resolve(DEFAULT_SETTINGS),
  loadOverrides: () => Promise.resolve({}),
  loadPanelState: () => Promise.resolve({ shrunk: false }),
  onSettingsChanged: () => () => undefined,
  saveOverrides: () => Promise.resolve(),
  saveSettings: () => Promise.resolve(),
  withOverrideKind: (all: unknown) => all,
}));

vi.mock("./GraphView.js", () => ({
  GraphView: (props: { fitKey: string; traceFrame: TraceFrame | null }) => {
    seen.views.push({ fitKey: props.fitKey, traceFrame: props.traceFrame });
    return null;
  },
}));

vi.mock("./TracePlayback.js", () => ({
  TracePlayback: (props: { frames: readonly TraceFrame[]; index: number; onIndexChange: (index: number) => void }) => {
    seen.players.push(props);
    return null;
  },
}));

const { App } = await import("./App.js");

let dom: Window;
let container: HTMLDivElement;

const trace = (...steps: string[]): string => `${TRACE_SENTINEL}0 ${steps.join(" ")}`;

function snapshot(slug: string, input: string, stdout = ""): Snapshot {
  return {
    slug,
    cases: [input],
    code: "",
    lang: "python3",
    source: "editor",
    at: 1,
    params: [{ name: "root", type: "TreeNode" }],
    stdoutByCase: [stdout],
  };
}

async function send(payload: Snapshot): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new dom.MessageEvent("message", {
      data: { channel: PANEL_CHANNEL, type: "snapshot", payload },
      source: dom as never,
      origin: "https://leetcode.com",
    }) as unknown as Event);
  });
  await vi.waitFor(async () => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    const key = seen.views.at(-1)?.fitKey ?? "";
    expect(key.startsWith(`${payload.slug}:`) && key.includes(`:${payload.cases[0]}:`)).toBe(true);
  }, { timeout: 5000, interval: 0 });
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
}

beforeEach(async () => {
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("parent", dom);
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    disconnect(): void {}
  });
  seen.views.length = 0;
  seen.players.length = 0;
  container = document.createElement("div") as unknown as HTMLDivElement;
  document.body.append(container as unknown as Node);
  await act(async () => {
    render(<App />, container);
  });
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

describe("App view fitting", () => {
  it("changes the fit key when the same case gets new content", async () => {
    await send(snapshot("same", "[1]"));
    const before = seen.views.at(-1)!.fitKey;
    await send(snapshot("same", "[1,2,3,4,5,6,7]"));
    expect(seen.views.at(-1)!.fitKey).not.toBe(before);
  });

  it("shows the first frame of a new trace in the same render that switches to it", async () => {
    await send(snapshot("first", "[1,2,3]", trace("@root=0", "@root=1", "@root=2")));
    const player = seen.players.at(-1)!;
    expect(player.frames.length).toBeGreaterThan(2);
    await act(async () => {
      player.onIndexChange(player.frames.length - 1);
    });
    expect(seen.players.at(-1)!.index).toBe(player.frames.length - 1);

    seen.views.length = 0;
    seen.players.length = 0;
    await send(snapshot("second", "[4,5,6]", trace("@root=0", "@root=1", "@root=2")));
    const frames = seen.players.at(-1)!.frames;
    expect(frames).not.toBe(player.frames);
    for (const props of seen.players.filter((p) => p.frames === frames)) expect(props.index).toBe(0);
    for (const view of seen.views) expect(view.traceFrame === null || view.traceFrame === frames[0]).toBe(true);
  });
});
