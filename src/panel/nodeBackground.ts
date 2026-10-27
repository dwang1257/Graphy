import type { Point, Prim } from "./drawing.js";

export const NODE_PATTERN_ID = "graphy-node-bg";
export const NODE_PATTERN_FILL = `url(#${NODE_PATTERN_ID})`;
const MIN_RADIUS = 4;
const MIN_EXTENT = 8;

function extent(points: readonly Point[]): number {
  if (points.length === 0) return 0;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

export function isPaintableNodeShape(prim: Prim, fill: string): boolean {
  if (!fill || fill === "none") return false;
  if (prim.kind === "ellipse") return prim.rx >= MIN_RADIUS && prim.ry >= MIN_RADIUS;
  if (prim.kind === "polygon") return extent(prim.points) >= MIN_EXTENT;
  return false;
}
