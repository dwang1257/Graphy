import type { Drawing, Point } from "./drawing.js";
import { polygonBox } from "./traceOverlay.js";

export const GLIDE_MS = 280;

export function nodeCenters(drawing: Drawing): Map<string, Point> {
  const out = new Map<string, Point>();
  for (const node of drawing.nodes.values()) {
    for (const item of node.items) {
      if (item.kind === "ellipse") {
        out.set(node.id, [item.cx, item.cy]);
        break;
      }
      if (item.kind === "polygon") {
        const box = polygonBox(item.points);
        if (box) out.set(node.id, [box.cx, box.cy]);
        break;
      }
    }
  }
  return out;
}

export interface GlideHandle {
  cancel(): void;
}

function clear(elements: readonly SVGGElement[]): void {
  for (const el of elements) {
    el.style.transition = "";
    el.style.transform = "";
    el.style.opacity = "";
  }
}

export function glide(root: Element, from: Drawing, to: Drawing, durationMs = GLIDE_MS): GlideHandle {
  const before = nodeCenters(from);
  const after = nodeCenters(to);
  const moved: SVGGElement[] = [];
  for (const node of root.querySelectorAll<SVGGElement>("g.node")) {
    const id = node.getAttribute("data-graphy-title") ?? "";
    const start = before.get(id);
    const end = after.get(id);
    if (!start || !end || (start[0] === end[0] && start[1] === end[1])) continue;
    node.style.transition = "none";
    node.style.transform = `translate(${start[0] - end[0]}px, ${start[1] - end[1]}px)`;
    moved.push(node);
  }
  const edges = [...root.querySelectorAll<SVGGElement>("g.edge")];
  if (moved.length === 0) return { cancel: () => undefined };
  for (const edge of edges) {
    edge.style.transition = "none";
    edge.style.opacity = "0";
  }
  const touched = [...moved, ...edges];
  let timer = 0;
  let inner = 0;
  const outer = requestAnimationFrame(() => {
    inner = requestAnimationFrame(() => {
      for (const node of moved) {
        node.style.transition = `transform ${durationMs}ms ease-in-out`;
        node.style.transform = "translate(0px, 0px)";
      }
      for (const edge of edges) {
        edge.style.transition = `opacity ${durationMs}ms ease-in-out`;
        edge.style.opacity = "";
      }
      timer = window.setTimeout(() => clear(touched), durationMs + 20);
    });
  });
  return {
    cancel() {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
      window.clearTimeout(timer);
      clear(touched);
    },
  };
}
