import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PLACEHOLDER } from "../core/dot/paintRoles.js";
import { initialTopology } from "../core/scene.js";
import type { TraceFrame } from "../core/trace.js";
import { DEFAULT_SETTINGS, THEME_COLORS } from "../settings/schema.js";
import { parseDrawing, type Drawing } from "./drawing.js";
import { GESTURE_CLASS, GESTURE_IDLE_MS, GraphView } from "./GraphView.js";
import { svgPaint, type SvgPaint } from "./svgPaint.js";

function drawingOf(width: number, height: number): Drawing {
  const objects = [{
    _gvid: 0,
    name: "a0",
    _draw_: [{ op: "c", color: PLACEHOLDER.nodeStroke }, { op: "C", color: PLACEHOLDER.nodeFill }, { op: "E", rect: [20, 30, 20, 20] }],
    _ldraw_: [{ op: "c", color: PLACEHOLDER.nodeInk }, { op: "T", pt: [20, 30], align: "c", text: "1" }],
  }];
  const page = [[0, 0], [0, height], [width, height], [width, 0]];
  return parseDrawing(JSON.stringify({ _draw_: [{ op: "P", points: page }], objects }), { kind: "binary-tree", directed: true, nodes: [], edges: [], ranks: [] });
}

const SVG = drawingOf(150, 75);

const frame: TraceFrame = {
  topology: initialTopology([]),
  labels: {},
  pointers: {},
  visited: ["a0"],
  frontier: [],
  dimmed: [],
  notes: {},
};

let dom: Window;
let container: HTMLDivElement;
let resize: (() => void) | undefined;

function stageBox(width: number, height: number): void {
  const stage = container.querySelector(".stage") as HTMLElement;
  stage.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) });
}

async function show(paint: SvgPaint, fitKey = "a", traceFrame: TraceFrame | null = null, drawing = SVG): Promise<void> {
  await act(async () => {
    render(<GraphView drawing={drawing} fitKey={fitKey} paint={paint} traceFrame={traceFrame} />, container);
  });
}

const viewport = (): HTMLElement => container.querySelector(".viewport") as HTMLElement;
const ellipse = (): Element => container.querySelector("ellipse")!;

beforeEach(() => {
  vi.useFakeTimers();
  dom = new Window();
  Object.assign(dom, { setTimeout, clearTimeout });
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("DOMParser", dom.DOMParser);
  vi.stubGlobal("XMLSerializer", dom.XMLSerializer);
  vi.stubGlobal("getComputedStyle", dom.getComputedStyle.bind(dom));
  for (const side of ["width", "height"] as const) {
    Object.defineProperty(dom.SVGSVGElement.prototype, side, {
      configurable: true,
      get(this: Element) {
        return { baseVal: { value: parseFloat(this.getAttribute(side) ?? "0") * 4 / 3 } };
      },
    });
  }
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) {
      resize = callback;
    }
    observe(): void {}
    disconnect(): void {}
  });
  container = document.createElement("div") as unknown as HTMLDivElement;
  document.body.append(container as unknown as Node);
});

afterEach(() => {
  render(null, container);
  resize = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("GraphView", () => {
  it("paints placeholder roles with the palette", async () => {
    await show(svgPaint("light", DEFAULT_SETTINGS.light, null, undefined));
    expect(ellipse().getAttribute("fill")).toBe(DEFAULT_SETTINGS.light.nodeFill);
    expect(ellipse().getAttribute("stroke")).toBe(THEME_COLORS.light.nodeStroke);
    expect(container.querySelector("g.node")?.getAttribute("data-graphy-title")).toBe("a0");
  });

  it("exposes the graph as a labelled image", async () => {
    await act(async () => {
      render(<GraphView drawing={SVG} fitKey="a" paint={svgPaint("light", DEFAULT_SETTINGS.light, null, undefined)} label="Binary tree, 1 node" />, container);
    });
    const stage = container.querySelector(".stage")!;
    expect(stage.getAttribute("role")).toBe("img");
    expect(stage.getAttribute("aria-label")).toBe("Binary tree, 1 node");
  });

  it("repaints colors in place, keeping the live svg and its trace overlay", async () => {
    await show(svgPaint("light", DEFAULT_SETTINGS.light, null, undefined), "a", frame);
    const svg = container.querySelector("svg");
    const node = container.querySelector("g.node")!;
    expect(node.getAttribute("data-graphy-state")).toBe("visited");
    expect(node.getAttribute("data-graphy-tone")).toBe("light");

    await show(svgPaint("light", { ...DEFAULT_SETTINGS.light, nodeFill: "#111111" }, null, undefined), "a", frame);
    expect(container.querySelector("svg")).toBe(svg);
    expect(ellipse().getAttribute("fill")).toBe("#111111");
    expect(node.getAttribute("data-graphy-state")).toBe("visited");
    expect(node.getAttribute("data-graphy-tone")).toBe("dark");
  });

  it("does not re-render for identical props", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    ellipse().setAttribute("data-probe", "kept");
    await show(paint);
    expect(ellipse().getAttribute("data-probe")).toBe("kept");
  });

  it("flags the viewport while a wheel gesture is active", async () => {
    await show(svgPaint("light", DEFAULT_SETTINGS.light, null, undefined));
    const stage = container.querySelector(".stage")!;
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    expect(viewport().classList.contains(GESTURE_CLASS)).toBe(true);
    vi.advanceTimersByTime(GESTURE_IDLE_MS - 10);
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(GESTURE_IDLE_MS - 10);
    expect(viewport().classList.contains(GESTURE_CLASS)).toBe(true);
    vi.advanceTimersByTime(20);
    expect(viewport().classList.contains(GESTURE_CLASS)).toBe(false);
  });

  it("refits on resize once per frame until the user moves the view", async () => {
    await show(svgPaint("light", DEFAULT_SETTINGS.light, null, undefined));
    stageBox(424, 224);
    resize?.();
    resize?.();
    vi.advanceTimersByTime(16);
    expect(viewport().style.transform).toBe("translate(52px, 32px) scale(1.6)");

    const stage = container.querySelector(".stage")!;
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(16);
    const zoomed = viewport().style.transform;
    stageBox(824, 424);
    resize?.();
    vi.advanceTimersByTime(16);
    expect(viewport().style.transform).toBe(zoomed);

    await show(svgPaint("light", DEFAULT_SETTINGS.light, null, undefined), "b");
    expect(viewport().style.transform).not.toBe(zoomed);
  });

  it("only zooms out, never in, when a trace step swaps the layout under the same fit key", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    stageBox(424, 224);
    await show(paint, "b");
    expect(viewport().style.transform).toBe("translate(52px, 32px) scale(1.6)");

    await show(paint, "b", null, drawingOf(300, 75));
    expect(viewport().style.transform).toBe("translate(12px, 62px) scale(1)");

    await show(paint, "b", null, drawingOf(75, 75));
    expect(viewport().style.transform).toBe("translate(12px, 62px) scale(1)");

    await show(paint, "c", null, drawingOf(75, 75));
    expect(viewport().style.transform).toBe("translate(132px, 32px) scale(1.6)");
  });

  it("refits once a stage that was hidden when the view changed gets its size back", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    stageBox(424, 224);
    const stage = container.querySelector(".stage")!;
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(16);
    stageBox(0, 0);
    await show(paint, "b");
    stageBox(424, 224);
    resize?.();
    vi.advanceTimersByTime(16);
    expect(viewport().style.transform).toBe("translate(52px, 32px) scale(1.6)");
  });

  it("re-attaches the live svg only when the view scale changed so Chrome lays its text out at the new scale", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    stageBox(424, 224);
    const svg = container.querySelector("svg");
    const append = vi.spyOn(viewport(), "append");
    await show(paint, "b");
    expect(viewport().style.transform).toBe("translate(52px, 32px) scale(1.6)");
    expect(append).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenLastCalledWith(svg);

    await show(paint, "b", { ...frame });
    await show(paint, "b", { ...frame, visited: [] });
    await show(paint, "c", { ...frame });
    expect(append).toHaveBeenCalledTimes(1);

    await show(paint, "c", { ...frame }, drawingOf(300, 75));
    expect(viewport().style.transform).toBe("translate(12px, 62px) scale(1)");
    expect(append).toHaveBeenCalledTimes(2);

    const stage = container.querySelector(".stage")!;
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(16);
    expect(append).toHaveBeenCalledTimes(2);
    await show(paint, "c", { ...frame, visited: [] }, drawingOf(300, 75));
    expect(append).toHaveBeenCalledTimes(3);

    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(16);
    await show(paint, "d", { ...frame, visited: [] }, drawingOf(300, 75));
    expect(viewport().style.transform).toBe("translate(12px, 62px) scale(1)");
    expect(append).toHaveBeenCalledTimes(4);
    expect(viewport().children.length).toBe(1);
    expect(container.querySelector("svg")).toBe(svg);
  });

  it("fits around content that overflows the svg box, such as pointer badges", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    stageBox(264, 224);
    const svg = container.querySelector("svg") as unknown as SVGSVGElement;
    svg.getBBox = () => ({ x: -15, y: -7.5, width: 180, height: 82.5 }) as DOMRect;
    await show(paint, "b");
    expect(viewport().style.transform).toBe("translate(32px, 67px) scale(1)");
  });

  it("refits when a trace frame's overlay leaves the stage until the user moves the view", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    await show(paint);
    stageBox(264, 224);
    await show(paint, "b");
    expect(viewport().style.transform).toBe("translate(12px, 52px) scale(1.2)");

    const svg = container.querySelector("svg") as unknown as SVGSVGElement;
    svg.getBBox = () => ({ x: 0, y: 0, width: 157.5, height: 75 }) as DOMRect;
    await show(paint, "b", { ...frame });
    expect(viewport().style.transform).toBe("translate(12px, 52px) scale(1.2)");

    svg.getBBox = () => ({ x: -15, y: -7.5, width: 180, height: 82.5 }) as DOMRect;
    await show(paint, "b", { ...frame });
    expect(viewport().style.transform).toBe("translate(32px, 67px) scale(1)");

    const stage = container.querySelector(".stage")!;
    stage.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: 10, cancelable: true }) as unknown as Event);
    vi.advanceTimersByTime(16);
    const zoomed = viewport().style.transform;
    svg.getBBox = () => ({ x: -150, y: -7.5, width: 315, height: 82.5 }) as DOMRect;
    await show(paint, "b", { ...frame });
    expect(viewport().style.transform).toBe(zoomed);
  });

  it("glides nodes to their new place when a trace moves to another layout, but not when the view changes", async () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    const shifted = (dx: number): Drawing => ({ ...SVG, nodes: new Map([...SVG.nodes].map(([id, node]) => [id, { ...node, items: node.items.map((item) => (item.kind === "ellipse" ? { ...item, cx: item.cx + dx } : item)) }])) });
    const moved = shifted(30);
    await show(paint, "a");
    await show(paint, "a", null, { ...moved, items: moved.items.map((item) => (item.kind === "node" ? { kind: "node", node: moved.nodes.get(item.node.id)! } : item)) });
    const node = container.querySelector("g.node") as unknown as SVGGElement;
    expect(node.style.transform).toBe("translate(-30px, 0px)");
    vi.advanceTimersByTime(1000);
    expect(node.style.transform).toBe("");

    await show(paint, "z", null, SVG);
    expect(node.style.transform).toBe("");
  });
});
