import type { FrameEdge, FrameView } from "../core/layoutPlan.js";
import type { TraceFrame } from "../core/trace.js";
import type { Drawing, DrawnEdge, DrawnNode, Point, Prim } from "./drawing.js";

export interface SceneVisibility {
  dynamic: ReadonlySet<string>;
  view: FrameView;
}

export interface ShownEdge {
  edge: DrawnEdge;
  reversed: boolean;
  role: FrameEdge["role"] | null;
  path: EdgePath;
}

export interface EdgePath {
  segments: ReadonlyArray<{ points: readonly Point[]; lead: Point | null; trail: Point | null; prim: Extract<Prim, { kind: "bezier" }> }>;
  arrows: readonly Prim[];
  start: Point | null;
  end: Point | null;
}

export interface Badge {
  key: string;
  className: "graphy-pointer" | "graphy-note";
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  text: string;
  title: string | null;
}

export interface Overlay {
  states: ReadonlyMap<string, string>;
  badges: readonly Badge[];
  active: ReadonlySet<string>;
}

export const EMPTY_OVERLAY: Overlay = { states: new Map(), badges: [], active: new Set() };

const BADGE_SLOTS = [-90, -45, -135, 0, 180, 45, 135, 90];
const NOTE_SLOTS = [0, 180, -90, 90, 45, -45, 135, -135];
const CLEAR_DEGREES = 40;
const GAP = 6;
const MAX_POINTER_NAMES = 3;
const MAX_POINTER_CHARS = 12;

export function isCell(id: string): boolean {
  return id.includes(".");
}

export function nodeShown(visibility: SceneVisibility | null, id: string): boolean {
  return !visibility || !visibility.dynamic.has(id) || visibility.view.nodes.has(id);
}

export function edgePath(edge: DrawnEdge, reversed: boolean): EdgePath {
  const merged = edge.head.length > 0 && edge.tail.length > 0;
  const beziers = edge.body.filter((prim): prim is Extract<Prim, { kind: "bezier" }> => prim.kind === "bezier");
  const segments = beziers.map((prim, i) => ({
    points: prim.points,
    prim,
    lead: merged && !reversed && i === 0 ? edge.start : null,
    trail: merged && reversed && i === beziers.length - 1 ? edge.end : null,
  }));
  const arrows = merged ? (reversed ? edge.tail : edge.head) : [...edge.head, ...edge.tail];
  const first = segments[0];
  const last = segments.at(-1);
  return {
    segments,
    arrows,
    start: first ? first.lead ?? first.points[0] ?? null : null,
    end: last ? last.trail ?? last.points.at(-1) ?? null : null,
  };
}

export function shownEdges(drawing: Drawing, visibility: SceneVisibility | null): Map<string, ShownEdge> {
  const out = new Map<string, ShownEdge>();
  for (const edge of drawing.edges.values()) {
    if (!visibility || !visibility.dynamic.has(edge.from)) {
      out.set(edge.id, { edge, reversed: false, role: null, path: edgePath(edge, false) });
      continue;
    }
    const shown = visibility.view.edges.get(edge.id);
    if (shown) out.set(edge.id, { edge, reversed: shown.reversed, role: shown.role, path: edgePath(edge, shown.reversed) });
  }
  return out;
}

interface ShapeBox {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export function polygonBox(points: readonly Point[]): ShapeBox | null {
  if (points.length === 0) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, rx: (right - left) / 2, ry: (bottom - top) / 2 };
}

function shapeBox(node: DrawnNode): ShapeBox | null {
  for (const item of node.items) {
    if (item.kind === "ellipse") return { cx: item.cx, cy: item.cy, rx: item.rx, ry: item.ry };
    if (item.kind === "polygon") return polygonBox(item.points);
  }
  return null;
}

function angleGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function pickSlot(angles: readonly number[], slots: readonly number[]): number {
  let best = slots[0]!;
  let bestGap = -1;
  for (const slot of slots) {
    const gap = Math.min(180, ...angles.map((angle) => angleGap(slot, angle)));
    if (gap >= CLEAR_DEGREES) return slot;
    if (gap > bestGap) {
      best = slot;
      bestGap = gap;
    }
  }
  return best;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function badge(key: string, box: ShapeBox, slot: number, className: Badge["className"], text: string, full = text): Badge {
  const rad = slot * Math.PI / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x = box.cx + (box.rx + GAP) * cos;
  const y = box.cy + (box.ry + GAP) * sin;
  return {
    key,
    className,
    x: round(x),
    y: round(sin < -0.3 ? y : sin > 0.3 ? y + 9 : y + 4),
    anchor: cos > 0.3 ? "start" : cos < -0.3 ? "end" : "middle",
    text,
    title: full === text ? null : full,
  };
}

function pointerText(names: readonly string[]): string {
  const clipped = names.slice(0, MAX_POINTER_NAMES).map((name) => (name.length > MAX_POINTER_CHARS ? `${name.slice(0, MAX_POINTER_CHARS - 1)}…` : name));
  return (names.length > MAX_POINTER_NAMES ? [...clipped, "…"] : clipped).join(", ");
}

export function traceOverlay(drawing: Drawing, frame: TraceFrame, edges: ReadonlyMap<string, ShownEdge>, visibility: SceneVisibility | null): Overlay {
  const states = new Map<string, string[]>();
  const add = (id: string | undefined, state: string): void => {
    if (!id) return;
    const bag = states.get(id) ?? [];
    if (!bag.includes(state)) bag.push(state);
    states.set(id, bag);
  };
  for (const id of frame.visited) add(id, "visited");
  for (const id of frame.frontier) add(id, "frontier");
  for (const id of frame.dimmed) add(id, "dimmed");
  add(frame.current, "current");

  const pointers = new Map<string, string[]>();
  for (const [name, id] of Object.entries(frame.pointers)) {
    if (isCell(id)) add(id, "pointer");
    else pointers.set(id, [...(pointers.get(id) ?? []), name]);
  }

  const notes = frame.note === undefined ? undefined : frame.notes[frame.note];
  const ends = new Map<string, Point[]>();
  for (const { edge, path } of edges.values()) {
    if (path.start) ends.set(edge.from, [...(ends.get(edge.from) ?? []), path.start]);
    if (path.end) ends.set(edge.to, [...(ends.get(edge.to) ?? []), path.end]);
  }

  const badges: Badge[] = [];
  for (const item of drawing.items) {
    if (item.kind !== "node") continue;
    const { id } = item.node;
    const names = pointers.get(id);
    const note = notes?.[id];
    if ((!names && note === undefined) || !nodeShown(visibility, id)) continue;
    const box = shapeBox(item.node);
    if (!box) continue;
    const angles = (ends.get(id) ?? []).map(([x, y]) => Math.atan2(y - box.cy, x - box.cx) * 180 / Math.PI);
    if (note !== undefined) {
      const slot = pickSlot(angles, NOTE_SLOTS);
      angles.push(slot);
      badges.push(badge(`note:${id}`, box, slot, "graphy-note", note));
    }
    if (names) badges.push(badge(`pointer:${id}`, box, pickSlot(angles, BADGE_SLOTS), "graphy-pointer", pointerText(names), names.join(", ")));
  }

  const active = new Set<string>();
  if (frame.edge) {
    const pair = [...frame.edge].sort().join(" ");
    for (const { edge } of edges.values()) {
      if ([edge.from, edge.to].sort().join(" ") === pair) active.add(edge.id);
    }
  }

  return { states: new Map([...states].map(([id, bag]) => [id, bag.join(" ")])), badges, active };
}
