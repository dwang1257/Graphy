import { limitCopy } from "../limits.js";
import { emptyModel, type GEdge, type GraphModel } from "../types.js";
import { isArray, isNestedArray, scalarText, type LCValue } from "./value.js";

export const DIRECTED_EDGE_NAMES = [
  "prerequisites", "times", "flights", "trust", "tickets", "relations", "redEdges", "blueEdges", "paths", "richer",
] as const;
export const EDGE_NAMES = [
  ...DIRECTED_EDGE_NAMES, "edges", "connections", "dislikes", "roads", "adjacentPairs", "equations",
  "edgeList", "edges1", "edges2", "meetings",
] as const;
export const ADJACENCY_NAMES = ["graph", "rooms", "adjList", "adjacencyList"] as const;
export const MATRIX_GRAPH_NAMES = ["isConnected"] as const;
export const GRAPH_NAMES = [...EDGE_NAMES, ...ADJACENCY_NAMES, ...MATRIX_GRAPH_NAMES] as const;
export const COUNT_NAMES = ["n", "numCourses", "numNodes", "N"] as const;

export type GraphForm = "edges" | "adjacency" | "matrix";

export interface GraphOptions {
  title?: string;
  name?: string;
  type?: string;
  count?: number;
  directed?: boolean;
}

const ONE_INDEXED_NAMES = ["times", "trust", "paths"];

export const NODE_TYPE = /(?:\b|_)Node\b/;

function has(names: readonly string[], name: string | undefined): boolean {
  return name !== undefined && names.includes(name);
}

export function graphLabel(text: string): string {
  return text.replace(/[\t\n\v\f\r %,=\u{E000}]/gu, (c) => `%${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(2, "0")}`);
}

function isIndex(v: LCValue, size: number): boolean {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= size;
}

function isIndexRows(value: LCValue[][]): boolean {
  return value.every((row) => row.every((v) => isIndex(v, value.length)));
}

export function isAdjacencyList(value: LCValue): boolean {
  if (!isNestedArray(value) || value.length < 2) return false;
  const triangle = value.every((row, i) => row.length === i + 1);
  const repeats = value.some((row) => new Set(row).size < row.length);
  return new Set(value.map((row) => row.length)).size > 1 && !triangle && !repeats && isIndexRows(value);
}

function isSquareBinary(value: LCValue[][]): boolean {
  return value.length > 0 && value.every((row) => row.length === value.length && row.every((v) => v === 0 || v === 1));
}

function isEdgeRows(value: LCValue[][]): boolean {
  const width = value[0]?.length ?? 2;
  return (width === 2 || width === 3) && value.every((row) => row.length === width && row.every((v) => !isArray(v) && v !== null));
}

export function graphForm(value: LCValue, options: GraphOptions = {}): GraphForm | undefined {
  if (value === null) return "adjacency";
  if (!isArray(value)) return undefined;
  if (value.length === 0) return has(EDGE_NAMES, options.name) ? "edges" : "adjacency";
  if (!isNestedArray(value)) return undefined;
  if (NODE_TYPE.test(options.type ?? "")) return "adjacency";
  if (has(EDGE_NAMES, options.name)) return isEdgeRows(value) ? "edges" : undefined;
  const matrix = isSquareBinary(value) && value.every((row, i) => row[i] === value[0]?.[0]);
  if (has(MATRIX_GRAPH_NAMES, options.name)) return isSquareBinary(value) ? "matrix" : undefined;
  if (has(ADJACENCY_NAMES, options.name)) {
    if (matrix) return "matrix";
    return isIndexRows(value) ? "adjacency" : undefined;
  }
  if (matrix) return "matrix";
  if (isAdjacencyList(value)) return "adjacency";
  if (isEdgeRows(value)) return "edges";
  return isIndexRows(value) ? "adjacency" : undefined;
}

interface Builder {
  model: GraphModel;
  ids: Map<string, string>;
  paneId: string;
}

function node(build: Builder, raw: LCValue): string {
  const label = scalarText(raw);
  const known = build.ids.get(label);
  if (known) return known;
  const id = `${build.paneId}${build.model.nodes.length}`;
  build.ids.set(label, id);
  build.model.nodes.push({ id, label, role: "normal" });
  return id;
}

function edge(build: Builder, from: string, to: string, label?: string): void {
  const entry: GEdge = { from, to, role: "normal" };
  if (label !== undefined) entry.label = label;
  if (!build.model.directed) entry.undirected = true;
  build.model.edges.push(entry);
}

function symmetric(pairs: ReadonlyArray<readonly [number, number]>): boolean {
  const set = new Set(pairs.map(([a, b]) => `${a},${b}`));
  return pairs.every(([a, b]) => set.has(`${b},${a}`));
}

function edgeLabels(rows: LCValue[][], { count, name, title }: GraphOptions): LCValue[] {
  const ends = rows.flatMap((row) => row.slice(0, 2));
  if (count === undefined) {
    const unique = [...new Map(ends.map((v) => [scalarText(v), v])).values()];
    return unique.every((v) => typeof v === "number") ? (unique as number[]).sort((a, b) => a - b) : unique;
  }
  const tooLarge = limitCopy(title ?? "Input", "node", count);
  if (tooLarge) throw new Error(tooLarge);
  const base = ends.includes(count) || (!ends.includes(0) && has(ONE_INDEXED_NAMES, name)) ? 1 : 0;
  return [...Array.from({ length: count }, (_, i) => i + base), ...ends];
}

function directedEdgeList(options: GraphOptions): boolean {
  return has(DIRECTED_EDGE_NAMES, options.name) && !(options.name === "paths" && options.count !== undefined);
}

function adjacencyPairs(rows: LCValue[][], form: "adjacency" | "matrix", base: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  rows.forEach((row, i) => {
    row.forEach((v, j) => {
      if (form === "matrix") {
        if (v === 1 && i !== j) pairs.push([i + base, j + base]);
      } else if (typeof v === "number") {
        pairs.push([i + base, v]);
      }
    });
  });
  return pairs;
}

export function isDirectedGraph(value: LCValue, options: GraphOptions = {}): boolean {
  if (options.directed !== undefined) return options.directed;
  const form = graphForm(value, options);
  if (!form || !isArray(value)) return true;
  if (form === "edges") return directedEdgeList(options);
  const base = NODE_TYPE.test(options.type ?? "") ? 1 : 0;
  return !symmetric(adjacencyPairs(value as LCValue[][], form, base));
}

export function parseGraph(value: LCValue, paneId: string, options: GraphOptions = {}): GraphModel {
  const model = emptyModel("graph", options.title);
  const build: Builder = { model, ids: new Map(), paneId };
  const form = graphForm(value, options);
  if (!form || !isArray(value)) {
    if (value !== null && value !== undefined) throw new Error(`${options.title ?? "Input"} is not a valid graph.`);
    if (options.directed !== undefined) model.directed = options.directed;
    return model;
  }
  const rows = value as LCValue[][];

  if (form === "edges") {
    model.directed = options.directed ?? directedEdgeList(options);
    for (const label of edgeLabels(rows, options)) node(build, label);
    for (const row of rows) {
      const weight = row.length > 2 ? scalarText(row[2] ?? null) : undefined;
      edge(build, node(build, row[0] ?? null), node(build, row[1] ?? null), weight);
    }
    return model;
  }

  const base = NODE_TYPE.test(options.type ?? "") ? 1 : 0;
  rows.forEach((_, i) => node(build, i + base));
  const pairs = adjacencyPairs(rows, form, base);
  model.directed = options.directed ?? !symmetric(pairs);
  const seen = new Set<string>();
  for (const [a, b] of pairs) {
    const key = model.directed || a <= b ? `${a}>${b}` : `${b}>${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edge(build, node(build, a), node(build, b));
  }
  return model;
}
