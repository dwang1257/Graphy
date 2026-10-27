import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { initialTopology } from "../core/scene.js";
import type { TraceFrame } from "../core/trace.js";
import { TracePlayback } from "./TracePlayback.js";

let dom: Window;
let container: HTMLDivElement;

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("navigator", dom.navigator);
  vi.stubGlobal("HTMLElement", dom.HTMLElement);
  vi.stubGlobal("Node", dom.Node);
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

function frame(patch: Partial<TraceFrame>): TraceFrame {
  return {
    topology: initialTopology([]),
    labels: {},
    pointers: {},
    visited: [],
    frontier: [],
    dimmed: [],
    notes: {},
    ...patch,
  };
}

async function mount(frames: TraceFrame[], index: number) {
  await act(async () => {
    render(
      <TracePlayback frames={frames} index={index} playing={false} onIndexChange={vi.fn()} onPlayingChange={vi.fn()} />,
      container,
    );
  });
  return [...container.querySelectorAll(".trace-watch-item")].map((item) => [
    item.getAttribute("data-state"),
    item.textContent,
  ]);
}

describe("TracePlayback", () => {
  const frames = [
    frame({}),
    frame({ current: "a0.0", pointers: { "r,c": "a0.0" } }),
    frame({ current: "a1.0", pointers: { "r,c": "a0.0", "nr,nc": "a1.0" } }),
  ];

  it("lists every grid pointer of the trace with its cell for the shown step", async () => {
    expect(await mount(frames, 2)).toEqual([
      ["pointer", "r,c(0, 0)"],
      ["current", "nr,nc(1, 0)"],
    ]);
    expect(await mount(frames, 0)).toEqual([
      ["gone", "r,c–"],
      ["gone", "nr,nc–"],
    ]);
  });

  it("names the per-node value shown beside graph nodes", async () => {
    const graph = [frame({}), frame({ note: "indeg", notes: { indeg: { a0: "1" } } })];
    expect(await mount(graph, 1)).toEqual([["note", "indegbeside nodes"]]);
    expect(await mount(graph, 0)).toEqual([["gone", "indeg–"]]);
  });

  it("leaves out the pointer row when no step points into a grid", async () => {
    expect(await mount([frame({}), frame({ current: "a1", pointers: { node: "a1" } })], 1)).toEqual([]);
    expect(container.querySelector(".trace-watch")).toBeNull();
    expect(container.querySelector(".trace-playback")).not.toBeNull();
  });

  async function controlled(index: number, playing = false) {
    const onIndexChange = vi.fn();
    const onPlayingChange = vi.fn();
    await act(async () => {
      render(
        <>
          <textarea />
          <TracePlayback frames={frames} index={index} playing={playing} onIndexChange={onIndexChange} onPlayingChange={onPlayingChange} />
        </>,
        container,
      );
    });
    return { onIndexChange, onPlayingChange };
  }

  function press(target: Element, key: string, init: { metaKey?: boolean } = {}): boolean {
    const event = new dom.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event as unknown as Event);
    return event.defaultPrevented;
  }

  it("describes the scrubber position as a step count", async () => {
    await controlled(1);
    expect(container.querySelector(".trace-scrub")?.getAttribute("aria-valuetext")).toBe("Step 2 of 3");
  });

  it("toggles play with Space and steps with the arrow keys from the page", async () => {
    const { onIndexChange, onPlayingChange } = await controlled(1);
    expect(press(document.body as unknown as Element, " ")).toBe(true);
    expect(onPlayingChange).toHaveBeenLastCalledWith(true);
    press(document.body as unknown as Element, "ArrowRight");
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
    press(document.body as unknown as Element, "ArrowLeft");
    expect(onIndexChange).toHaveBeenLastCalledWith(1);
    expect(onPlayingChange).toHaveBeenLastCalledWith(false);
  });

  it("restarts from the first step when Space plays a finished trace", async () => {
    const { onIndexChange, onPlayingChange } = await controlled(2);
    press(container.querySelector(".trace-scrub")!, " ");
    expect(onIndexChange).toHaveBeenLastCalledWith(0);
    expect(onPlayingChange).toHaveBeenLastCalledWith(true);
  });

  it("leaves keys alone while typing or with modifiers", async () => {
    const { onIndexChange, onPlayingChange } = await controlled(1);
    const textarea = container.querySelector("textarea")!;
    expect(press(textarea, " ")).toBe(false);
    expect(press(textarea, "ArrowLeft")).toBe(false);
    expect(press(document.body as unknown as Element, "ArrowRight", { metaKey: true })).toBe(false);
    expect(press(container.querySelector(".trace-scrub")!, "ArrowRight")).toBe(false);
    expect(press(container.querySelector(".trace-btn")!, " ")).toBe(false);
    expect(onIndexChange).not.toHaveBeenCalled();
    expect(onPlayingChange).not.toHaveBeenCalled();
  });

  it("keeps counting when arrow keys repeat faster than the parent re-renders", async () => {
    const { onIndexChange } = await controlled(0);
    press(document.body as unknown as Element, "ArrowRight");
    press(document.body as unknown as Element, "ArrowRight");
    expect(onIndexChange.mock.calls).toEqual([[1], [2]]);
  });

  it("keeps the step buttons focusable at either end of the trace", async () => {
    const prev = (): Element => container.querySelector('[aria-label="Previous step"]')!;
    const next = (): Element => container.querySelector('[aria-label="Next step"]')!;
    await controlled(0);
    expect([prev().hasAttribute("disabled"), prev().getAttribute("aria-disabled")]).toEqual([false, "true"]);
    expect(next().getAttribute("aria-disabled")).toBe("false");
    const { onIndexChange } = await controlled(2);
    expect([next().hasAttribute("disabled"), next().getAttribute("aria-disabled")]).toEqual([false, "true"]);
    (next() as HTMLElement).click();
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
  });

  it("steps with the arrow keys from the playback buttons", async () => {
    const { onIndexChange } = await controlled(1);
    press(container.querySelector(".trace-btn")!, "ArrowRight");
    expect(onIndexChange).toHaveBeenLastCalledWith(2);
  });

  it("stops listening once the trace is gone", async () => {
    const { onPlayingChange } = await controlled(1);
    await act(async () => {
      render(<TracePlayback frames={[]} index={0} playing={false} onIndexChange={vi.fn()} onPlayingChange={vi.fn()} />, container);
    });
    press(document.body as unknown as Element, " ");
    expect(onPlayingChange).not.toHaveBeenCalled();
  });

  it("advances one step per tick only once the next step's layout is ready", async () => {
    vi.useFakeTimers();
    Object.assign(dom, { setTimeout, clearTimeout });
    try {
      const onIndexChange = vi.fn();
      const onPlayingChange = vi.fn();
      const play = async (ready: boolean): Promise<void> => {
        await act(async () => {
          render(<TracePlayback frames={frames} index={0} isReady={() => ready} playing onIndexChange={onIndexChange} onPlayingChange={onPlayingChange} />, container);
        });
      };
      await play(false);
      vi.advanceTimersByTime(5000);
      expect(onIndexChange).not.toHaveBeenCalled();
      await play(true);
      vi.advanceTimersByTime(649);
      expect(onIndexChange).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onIndexChange.mock.calls).toEqual([[1]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops playing after the last step", async () => {
    vi.useFakeTimers();
    Object.assign(dom, { setTimeout, clearTimeout });
    try {
      const onPlayingChange = vi.fn();
      await act(async () => {
        render(<TracePlayback frames={frames} index={2} playing onIndexChange={vi.fn()} onPlayingChange={onPlayingChange} />, container);
      });
      vi.advanceTimersByTime(650);
      expect(onPlayingChange).toHaveBeenLastCalledWith(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
