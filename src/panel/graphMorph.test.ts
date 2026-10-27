import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseDrawing, type Drawing } from "./drawing.js";
import { GLIDE_MS, glide, nodeCenters } from "./graphMorph.js";

function drawing(a0: [number, number], a1: [number, number]): Drawing {
  const objects = [
    { _gvid: 0, name: "a0", _draw_: [{ op: "E", rect: [...a0, 10, 10] }] },
    { _gvid: 1, name: "a1", _draw_: [{ op: "P", points: [[a1[0] - 5, a1[1] - 5], [a1[0] + 5, a1[1] - 5], [a1[0] + 5, a1[1] + 5], [a1[0] - 5, a1[1] + 5]] }] },
  ];
  return parseDrawing(JSON.stringify({ bb: "0,0,100,100", objects }), { kind: "binary-tree", directed: true, nodes: [], edges: [], ranks: [] });
}

let root: Element;

beforeEach(() => {
  vi.useFakeTimers();
  const dom = new Window();
  Object.assign(dom, { setTimeout, clearTimeout });
  vi.stubGlobal("window", dom);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16));
  vi.stubGlobal("cancelAnimationFrame", (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  root = dom.document.createElement("div") as unknown as Element;
  root.innerHTML = `<svg><g class="node" data-graphy-title="a0"></g><g class="node" data-graphy-title="a1"></g><g class="edge"></g></svg>`;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const style = (selector: string): CSSStyleDeclaration => (root.querySelector(selector) as unknown as SVGGElement).style;

describe("nodeCenters", () => {
  it("reads node centers from ellipses and polygons in svg coordinates", () => {
    expect([...nodeCenters(drawing([10, 20], [50, 60]))]).toEqual([["a0", [10, -20]], ["a1", [50, -60]]]);
  });
});

describe("glide", () => {
  it("starts moved nodes from their old place, fades edges in, then clears every inline style", () => {
    glide(root, drawing([10, 20], [50, 60]), drawing([10, 20], [70, 60]));
    expect(style('[data-graphy-title="a1"]').transform).toBe("translate(-20px, 0px)");
    expect(style('[data-graphy-title="a0"]').transform).toBe("");
    expect(style("g.edge").opacity).toBe("0");
    vi.advanceTimersByTime(32);
    expect(style('[data-graphy-title="a1"]').transform).toBe("translate(0px, 0px)");
    expect(style('[data-graphy-title="a1"]').transition).toContain(`${GLIDE_MS}ms`);
    vi.advanceTimersByTime(GLIDE_MS + 20);
    expect(style('[data-graphy-title="a1"]').transform).toBe("");
    expect(style("g.edge").opacity).toBe("");
  });

  it("leaves the scene alone when nothing moved", () => {
    glide(root, drawing([10, 20], [50, 60]), drawing([10, 20], [50, 60]));
    expect(style("g.edge").opacity).toBe("");
  });

  it("cancels pending frames and restores the scene", () => {
    const handle = glide(root, drawing([10, 20], [50, 60]), drawing([30, 20], [50, 60]));
    handle.cancel();
    vi.advanceTimersByTime(1000);
    expect(style('[data-graphy-title="a0"]').transform).toBe("");
    expect(style("g.edge").opacity).toBe("");
  });
});
