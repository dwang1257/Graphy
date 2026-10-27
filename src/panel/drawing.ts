import { cellId, gridPaneOf } from "../core/scene.js";
import { roleOfPlaceholder } from "../core/dot/paintRoles.js";
import type { GraphModel, MatrixData } from "../core/types.js";

export type Point = readonly [number, number];

interface Stroke {
  stroke: string;
  width: number;
  dash: string | null;
}

export type Prim =
  | ({ kind: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: string } & Stroke)
  | ({ kind: "polygon"; points: readonly Point[]; fill: string } & Stroke)
  | ({ kind: "polyline"; points: readonly Point[] } & Stroke)
  | ({ kind: "bezier"; points: readonly Point[] } & Stroke)
  | { kind: "text"; x: number; y: number; anchor: "start" | "middle" | "end"; size: number; fill: string; text: string };

export interface DrawnCell {
  kind: "cell";
  id: string;
  href: string;
  prims: readonly Prim[];
}

export type NodeItem = Prim | DrawnCell;

export interface DrawnNode {
  id: string;
  items: readonly NodeItem[];
}

export interface DrawnEdge {
  id: string;
  from: string;
  to: string;
  body: readonly Prim[];
  head: readonly Prim[];
  tail: readonly Prim[];
  label: readonly Prim[];
  start: Point | null;
  end: Point | null;
}

export type DrawnItem = { kind: "node"; node: DrawnNode } | { kind: "edge"; edge: DrawnEdge };

export interface Drawing {
  width: number;
  height: number;
  translate: Point;
  directed: boolean;
  items: readonly DrawnItem[];
  nodes: ReadonlyMap<string, DrawnNode>;
  edges: ReadonlyMap<string, DrawnEdge>;
}

interface JsonOp {
  op: string;
  color?: string;
  style?: string;
  size?: number;
  rect?: number[];
  points?: number[][];
  pt?: number[];
  align?: string;
  text?: string;
}

interface JsonObject {
  _gvid: number;
  name: string;
  nodes?: number[];
  _draw_?: JsonOp[];
  _ldraw_?: JsonOp[];
}

interface JsonEdge {
  _gvid: number;
  tail: number;
  head: number;
  id?: string;
  pos?: string;
  _draw_?: JsonOp[];
  _ldraw_?: JsonOp[];
  _hdraw_?: JsonOp[];
  _tdraw_?: JsonOp[];
}

interface JsonGraph {
  directed?: boolean;
  bb?: string;
  pad?: string;
  _draw_?: JsonOp[];
  objects?: JsonObject[];
  edges?: JsonEdge[];
}

const DASHES: Record<string, string | null> = { dashed: "5,2", dotted: "1,5", solid: null };
const ALIGN: Record<string, "start" | "middle" | "end"> = { l: "start", c: "middle", r: "end" };
const DEFAULT_PAD = 4;

function colorOf(raw: string | undefined): string {
  if (!raw) return "black";
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(raw);
  if (!hex) return raw;
  return hex[2]!.toLowerCase() === "00" ? "none" : `#${hex[1]}`;
}

function point(raw: number[] | undefined): Point {
  return [raw?.[0] ?? 0, -(raw?.[1] ?? 0)];
}

class Pen {
  stroke = "black";
  fill = "black";
  width = 1;
  dash: string | null = null;
  size = 14;

  apply(op: JsonOp): Prim | null {
    switch (op.op) {
      case "c":
        this.stroke = colorOf(op.color);
        return null;
      case "C":
        this.fill = colorOf(op.color);
        return null;
      case "S": {
        const style = op.style ?? "";
        const width = /^setlinewidth\(([\d.]+)\)$/.exec(style);
        if (width) this.width = Number(width[1]);
        else if (style === "bold") this.width = 2;
        else if (style in DASHES) this.dash = DASHES[style]!;
        return null;
      }
      case "F":
        this.size = op.size ?? this.size;
        return null;
      case "E":
      case "e": {
        const [x = 0, y = 0, rx = 0, ry = 0] = op.rect ?? [];
        return { kind: "ellipse", cx: x, cy: -y, rx, ry, fill: op.op === "E" ? this.fill : "none", ...this.line() };
      }
      case "P":
      case "p":
        return { kind: "polygon", points: (op.points ?? []).map(point), fill: op.op === "P" ? this.fill : "none", ...this.line() };
      case "L":
        return { kind: "polyline", points: (op.points ?? []).map(point), ...this.line() };
      case "B":
      case "b":
        return { kind: "bezier", points: (op.points ?? []).map(point), ...this.line() };
      case "T": {
        const [x, y] = point(op.pt);
        return { kind: "text", x, y, anchor: ALIGN[op.align ?? "c"] ?? "middle", size: this.size, fill: this.stroke, text: op.text ?? "" };
      }
      default:
        return null;
    }
  }

  draw(ops: readonly JsonOp[] | undefined): Prim[] {
    return (ops ?? []).flatMap((op) => this.apply(op) ?? []);
  }

  private line(): Stroke {
    return { stroke: this.stroke, width: this.width, dash: this.dash };
  }
}

function boxOf(points: readonly Point[]): { left: number; right: number; top: number; bottom: number } {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

function cellIds(matrix: MatrixData, pane: string): string[] {
  return matrix.rows.flatMap((row, r) => row.flatMap((cell, c) => (cell ? [cellId(pane, r, c)] : [])));
}

function isCellStart(prim: Prim): prim is Extract<Prim, { kind: "polygon" }> {
  if (prim.kind !== "polygon") return false;
  const role = roleOfPlaceholder(prim.fill);
  return role === "cellFill" || role === "cellEmptyFill";
}

function centered(prim: Prim, box: ReturnType<typeof boxOf>): Prim {
  return prim.kind === "text" ? { ...prim, x: (box.left + box.right) / 2, anchor: "middle" } : prim;
}

function groupCells(prims: readonly Prim[], ids: readonly string[], pane: string): NodeItem[] {
  if (prims.filter(isCellStart).length !== ids.length) return [...prims];
  const items: NodeItem[] = [];
  let open: { id: string; prims: Prim[]; box: ReturnType<typeof boxOf> } | null = null;
  let next = 0;
  const close = (): void => {
    if (!open) return;
    const [, r, c] = /^[a-y](\d+)\.(\d+)$/.exec(open.id) ?? [];
    items.push({ kind: "cell", id: open.id, href: `graphy://cell/${pane}/${r}/${c}`, prims: open.prims });
    open = null;
  };
  for (const prim of prims) {
    if (isCellStart(prim)) {
      close();
      open = { id: ids[next++]!, prims: [prim], box: boxOf(prim.points) };
      continue;
    }
    const inside = open && (prim.kind !== "text" || (prim.x >= open.box.left && prim.x <= open.box.right && prim.y >= open.box.top && prim.y <= open.box.bottom));
    if (open && inside) {
      open.prims.push(centered(prim, open.box));
      continue;
    }
    close();
    items.push(prim);
  }
  close();
  return items;
}

function endpoints(pos: string | undefined): { start: Point | null; end: Point | null } {
  let start: Point | null = null;
  let end: Point | null = null;
  for (const token of (pos ?? "").split(";")[0]!.trim().split(/\s+/)) {
    const [, which, x, y] = /^([se]),(-?[\d.e+-]+),(-?[\d.e+-]+)$/.exec(token) ?? [];
    if (which === undefined) continue;
    const at: Point = [Number(x), -Number(y)];
    if (which === "s") start = at;
    else end = at;
  }
  return { start, end };
}

function pageOf(graph: JsonGraph): { width: number; height: number; translate: Point } {
  const page = graph._draw_?.find((op) => op.op === "P" && (op.points?.length ?? 0) >= 4)?.points;
  if (page) {
    const xs = page.map(([x = 0]) => x);
    const ys = page.map(([, y = 0]) => y);
    const [left, right, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    return { width: Math.round(right - left), height: Math.round(top - bottom), translate: [-left, top] };
  }
  const pad = graph.pad === undefined ? DEFAULT_PAD : Number(graph.pad) * 72;
  const [, , w = 0, h = 0] = (graph.bb ?? "0,0,0,0").split(",").map(Number);
  return { width: Math.round(w + 2 * pad), height: Math.round(h + 2 * pad), translate: [pad, h + pad] };
}

export function parseDrawing(json: string, model: GraphModel): Drawing {
  const graph = JSON.parse(json) as JsonGraph;
  const matrices = new Map(model.nodes.flatMap((node) => (node.matrix ? [[node.id, node.matrix] as const] : [])));
  const objects = new Map<number, JsonObject>();
  for (const object of graph.objects ?? []) if (!object.nodes) objects.set(object._gvid, object);

  const nodes = new Map<string, DrawnNode>();
  for (const object of objects.values()) {
    const pen = new Pen();
    const prims = [...pen.draw(object._draw_), ...pen.draw(object._ldraw_)];
    const matrix = matrices.get(object.name);
    const pane = gridPaneOf(object.name);
    const items = matrix && pane ? groupCells(prims, cellIds(matrix, pane), pane) : prims;
    nodes.set(object.name, { id: object.name, items });
  }

  const edges = new Map<string, DrawnEdge>();
  const outgoing = new Map<number, DrawnEdge[]>();
  for (const raw of [...(graph.edges ?? [])].sort((a, b) => a._gvid - b._gvid)) {
    const from = objects.get(raw.tail)?.name;
    const to = objects.get(raw.head)?.name;
    if (from === undefined || to === undefined) continue;
    const pen = new Pen();
    const body = pen.draw(raw._draw_);
    const head = pen.draw(raw._hdraw_);
    const tail = pen.draw(raw._tdraw_);
    const label = pen.draw(raw._ldraw_);
    const edge: DrawnEdge = { id: raw.id ?? `e${raw._gvid}`, from, to, body, head, tail, label, ...endpoints(raw.pos) };
    edges.set(edge.id, edge);
    outgoing.set(raw.tail, [...(outgoing.get(raw.tail) ?? []), edge]);
  }

  const items: DrawnItem[] = [];
  const emitted = new Set<string>();
  const emit = (id: string): void => {
    const node = nodes.get(id);
    if (!node || emitted.has(id)) return;
    emitted.add(id);
    if (node.items.length > 0) items.push({ kind: "node", node });
  };
  for (const [gvid, object] of [...objects].sort(([a], [b]) => a - b)) {
    emit(object.name);
    for (const edge of outgoing.get(gvid) ?? []) {
      emit(edge.to);
      if (edge.body.length + edge.head.length + edge.tail.length + edge.label.length > 0) items.push({ kind: "edge", edge });
    }
  }

  return { ...pageOf(graph), directed: graph.directed !== false, items, nodes, edges };
}
