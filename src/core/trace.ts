import { cellId, childrenOf, initialTopology, kindOf, layoutKeyOf, visibleIds, type NodeKind, type SceneNode, type SceneTopology } from "./scene.js";
import { TRACE_SENTINEL, traceLines } from "./traceWire.js";
import { graphLabel } from "./parse/graph.js";
import type { Links, NodeLinks, Pane } from "./types.js";

export const MAX_TRACE_FRAMES = 4_000;
const MAX_LABEL = 12;

export interface TraceFrame {
  topology: SceneTopology;
  layoutKey: string;
  labels: Readonly<Record<string, string>>;
  current?: string;
  pointers: Readonly<Record<string, string>>;
  visited: readonly string[];
  frontier: readonly string[];
  dimmed: readonly string[];
  notes: Readonly<Record<string, Readonly<Record<string, string>>>>;
  note?: string;
  edge?: readonly [string, string];
}

export interface Trace {
  frames: TraceFrame[];
  truncated: boolean;
}

export const EMPTY_TRACE: Trace = { frames: [], truncated: false };

type Ref = string | null;

export type TraceOp =
  | { t: "visit"; ref: string }
  | { t: "unvisit"; ref: string }
  | { t: "value"; ref: string; label: string }
  | { t: "link"; ref: string; side: "<" | ">"; to: Ref }
  | { t: "children"; ref: string; to: string[] }
  | { t: "alloc"; kind: NodeKind; ref: string; label: string }
  | { t: "pointer"; name: string | null; to: Ref }
  | { t: "front"; add: boolean; ref: string }
  | { t: "frontier"; refs: string[] }
  | { t: "del"; ref: string }
  | { t: "result"; ref: Ref }
  | { t: "note"; name: string; ref: string; value: string }
  | { t: "clear" }
  | { t: "arg"; kind: NodeKind; pane: string; name: string; labels: string[] | null };

export type TraceStep = TraceOp[] | "~";

const KIND_CODES: Record<string, NodeKind> = { t: "tree", l: "list", n: "nary" };

function nodeRef(raw: string): string | undefined {
  const [, pane = "", index] = /^([b-z]?)(\d+)$/.exec(raw) ?? [];
  return index === undefined ? undefined : `${pane || "a"}${index}`;
}

function anyRef(raw: string): Ref | undefined {
  if (raw === "-") return null;
  if (raw.startsWith("$")) return raw.length > 1 ? raw : undefined;
  const [, pane = "", row, col] = /^([b-y]?)(\d+)\.(\d+)$/.exec(raw) ?? [];
  if (row !== undefined && col !== undefined) return `${pane || "a"}${row}.${col}`;
  return nodeRef(raw);
}

export function parseAutoLine(line: string): TraceStep[] {
  const steps: TraceStep[] = [];
  for (const token of line.replace(TRACE_SENTINEL, "").trimEnd().split(" ").slice(1)) {
    if (token === "") continue;
    if (token === "~") {
      steps.push("~");
      break;
    }
    steps.push(token.split(",").flatMap((raw) => parseOp(raw) ?? []));
  }
  return steps;
}

function parseOp(raw: string): TraceOp | undefined {
  const rest = raw.slice(1);
  switch (raw.charAt(0)) {
    case "+": {
      const [, kind = "", ref, label = ""] = /^([tln])(z\d+)=(.*)$/.exec(rest) ?? [];
      const nodeKind = KIND_CODES[kind];
      return nodeKind && ref ? { t: "alloc", kind: nodeKind, ref, label: label.slice(0, MAX_LABEL) } : undefined;
    }
    case "@": {
      const [, name = "", target = ""] = /^([A-Za-z_]\w*(?::[A-Za-z_]\w*)?)?=(.*)$/.exec(rest) ?? [];
      const to = anyRef(target);
      return to === undefined ? undefined : { t: "pointer", name: name.replace(":", ",") || null, to };
    }
    case "&": {
      const [, sign, target = ""] = /^([+-])(.+)$/.exec(rest) ?? [];
      const ref = anyRef(target);
      return sign && ref ? { t: "front", add: sign === "+", ref } : undefined;
    }
    case "-": {
      const ref = anyRef(rest);
      return ref ? { t: "unvisit", ref } : undefined;
    }
    case ":": {
      const [, kind = "", pane = "", name = "", labels] = /^([tln])([b-y]?)=(\w*)(?:=(.*))?$/.exec(rest) ?? [];
      const nodeKind = KIND_CODES[kind];
      return nodeKind ? { t: "arg", kind: nodeKind, pane: pane || "a", name, labels: labels === undefined ? null : labels.split("|") } : undefined;
    }
    case "!": {
      const ref = nodeRef(rest);
      return ref ? { t: "del", ref } : undefined;
    }
    case "^": {
      const ref = rest === "-" ? null : nodeRef(rest);
      return ref === undefined ? undefined : { t: "result", ref };
    }
    case "%": {
      const [, name, target = "", value = ""] = /^([A-Za-z_]\w*):([^=]+)=(.*)$/.exec(rest) ?? [];
      const ref = anyRef(target);
      return name && ref ? { t: "note", name, ref, value: value.slice(0, MAX_LABEL) } : undefined;
    }
  }
  const [, cell, written = ""] = /^([b-y]?\d+\.\d+)=(.*)$/.exec(raw) ?? [];
  const cellRef = cell === undefined ? undefined : anyRef(cell);
  if (cellRef) return { t: "value", ref: cellRef, label: written.slice(0, MAX_LABEL) };
  const [, owner = "", op, value = ""] = /^([b-z]?\d+)([=<>*])(.*)$/.exec(raw) ?? [];
  const ref = nodeRef(owner);
  if (ref && op === "=") return { t: "value", ref, label: value.slice(0, MAX_LABEL) };
  if (ref && (op === "<" || op === ">")) {
    const to = value === "-" ? null : nodeRef(value);
    return to === undefined ? undefined : { t: "link", ref, side: op, to };
  }
  if (ref && op === "*") return { t: "children", ref, to: value === "-" ? [] : value.split("|").flatMap((child) => nodeRef(child) ?? []) };
  const visit = anyRef(raw);
  return visit ? { t: "visit", ref: visit } : undefined;
}

const MANUAL = /^\s*#graphy\s+(.*)$/i;

type Verb = "current" | "visit" | "walk" | "enqueue" | "dequeue" | "frontier" | "clear";

const VERBS: Record<string, Verb> = {
  current: "current",
  curr: "current",
  c: "current",
  visit: "visit",
  v: "visit",
  walk: "walk",
  enqueue: "enqueue",
  dequeue: "dequeue",
  frontier: "frontier",
  clear: "clear",
};

function verbOf(token: string): Verb | undefined {
  return VERBS[token.toLowerCase()];
}

export function parseManualText(text: string): Array<{ verb: Verb; refs: string[] }> {
  const out: Array<{ verb: Verb; refs: string[] }> = [];
  for (const line of text.split(/\r?\n/)) {
    const match = MANUAL.exec(line);
    if (!match) continue;
    const tokens = (match[1] ?? "").replace(/\s*,\s*/g, ",").trim().split(/\s+/).filter(Boolean);
    let index = 0;
    while (index < tokens.length) {
      const verb = verbOf(tokens[index] ?? "");
      index += 1;
      if (!verb) continue;
      const refs: string[] = [];
      while (index < tokens.length && !verbOf(tokens[index] ?? "")) {
        refs.push(tokens[index] ?? "");
        index += 1;
      }
      out.push({ verb, refs });
    }
  }
  return out;
}

function manualResolver(panes: readonly Pane[], topology: SceneTopology): (raw: string) => string | undefined {
  const grids = panes.filter((pane) => pane.model.kind === "matrix");
  const labels = new Map<string, string>();
  const ids = new Set<string>();
  const add = (id: string, label: string): void => {
    ids.add(id);
    if (!labels.has(label)) labels.set(label, id);
  };
  for (const id of visibleIds(topology)) add(id, topology.nodes[id]?.label ?? "");
  for (const pane of panes) if (pane.model.kind === "graph") for (const node of pane.model.nodes) add(node.id, node.label);
  return (raw) => {
    const [, pane, row, col] = /^@?([a-y]?)(\d+)[,.](\d+)$/.exec(raw) ?? [];
    const grid = pane ? grids.find((entry) => entry.id === pane) : grids[0];
    if (grid && row !== undefined && col !== undefined) return cellId(grid.id, Number(row), Number(col));
    const labelled = labels.get(raw);
    if (labelled !== undefined) return labelled;
    const [, legacy] = /^(?:n|@)(\d+)$/i.exec(raw) ?? [];
    if (legacy !== undefined) return `a${legacy}`;
    return ids.has(raw) ? raw : undefined;
  };
}

function manualSteps(text: string, panes: readonly Pane[], topology: SceneTopology): TraceStep[] {
  const steps: TraceStep[] = [];
  const resolve = manualResolver(panes, topology);
  for (const { verb, refs } of parseManualText(text)) {
    if (verb === "clear") {
      steps.push([{ t: "clear" }]);
      continue;
    }
    if (verb === "frontier") {
      steps.push([{ t: "frontier", refs: refs.flatMap((raw) => resolve(raw) ?? []) }]);
      continue;
    }
    for (const raw of refs) {
      const ref = resolve(raw);
      if (!ref) continue;
      if (verb === "current") steps.push([{ t: "pointer", name: null, to: ref }]);
      else if (verb === "visit") steps.push([{ t: "visit", ref }]);
      else if (verb === "walk") steps.push([{ t: "pointer", name: null, to: ref }, { t: "visit", ref }]);
      else steps.push([{ t: "front", add: verb === "enqueue", ref }]);
    }
  }
  return steps;
}

function cellText(ref: string, panes: readonly Pane[]): string | undefined {
  const [, id, r, c] = /^([a-y])(\d+)\.(\d+)$/.exec(ref) ?? [];
  const pane = panes.find((entry) => entry.id === id);
  const row = pane?.model.kind === "matrix" ? pane.model.matrix?.rows[Number(r)] : undefined;
  return row?.[Number(c)]?.text;
}

function linkField(kind: NodeKind, side: "<" | ">"): Exclude<keyof NodeLinks, "children"> | undefined {
  if (kind === "nary") return undefined;
  if (kind === "list") return side === ">" ? "next" : "random";
  return side === "<" ? "left" : "right";
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

interface WorkTopology {
  order: string[];
  nodes: Record<string, SceneNode>;
  links: Links;
  deleted: Set<string>;
}

class Player {
  private topology: SceneTopology;
  private layoutKey: string;
  private labels: Record<string, string> = {};
  private current: string | undefined;
  private pointers: Record<string, string> = {};
  private visited: string[] = [];
  private visitedSet = new Set<string>();
  private frontier: string[] = [];
  private dimmed: string[] = [];
  private notes: Record<string, Record<string, string>> = {};
  private note: string | undefined;
  private mover: string | undefined;
  private source: string | undefined;
  private readonly graphIds = new Map<string, string>();
  private readonly graphNodes = new Set<string>();
  private readonly alias = new Map<string, { pane: string; offset: number }>();
  private readonly bound = new Set<string>();
  private declared = false;
  private work: WorkTopology | null = null;
  private owned = { labels: false, pointers: false, visited: false, notes: new Set<string>() };
  private layoutDirty = false;
  private changed = false;

  constructor(private readonly panes: readonly Pane[], initial: SceneTopology) {
    this.topology = initial;
    this.layoutKey = layoutKeyOf(initial);
    for (const pane of panes) {
      if (pane.model.kind !== "graph") continue;
      for (const node of pane.model.nodes) {
        this.graphNodes.add(node.id);
        const label = graphLabel(node.label);
        if (!this.graphIds.has(label)) this.graphIds.set(label, node.id);
      }
    }
  }

  frame(): TraceFrame {
    if (this.layoutDirty) {
      this.layoutKey = layoutKeyOf(this.topology);
      this.layoutDirty = false;
    }
    this.owned = { labels: false, pointers: false, visited: false, notes: new Set() };
    this.work = null;
    this.changed = false;
    const frame: TraceFrame = {
      topology: this.topology,
      layoutKey: this.layoutKey,
      labels: this.labels,
      pointers: this.pointers,
      visited: this.visited,
      frontier: this.frontier,
      dimmed: this.dimmed,
      notes: this.notes,
    };
    if (this.current !== undefined) frame.current = this.current;
    if (this.note !== undefined) frame.note = this.note;
    const from = this.source === undefined ? undefined : this.pointers[this.source];
    const to = this.mover === undefined ? undefined : this.pointers[this.mover];
    if (from !== undefined && to !== undefined && from !== to) frame.edge = [from, to];
    return frame;
  }

  get dirty(): boolean {
    return this.changed;
  }

  private known(ref: string): boolean {
    return this.isNode(ref) || this.cellLabel(ref) !== undefined;
  }

  private cellLabel(ref: string): string | undefined {
    return ref.includes(".") ? cellText(ref, this.panes) : undefined;
  }

  private isNode(ref: string): boolean {
    return this.topology.nodes[ref] !== undefined || this.graphNodes.has(ref);
  }

  private resolve(ref: string): string | undefined {
    if (ref.startsWith("$")) return this.graphIds.get(ref.slice(1));
    const [, pane = "", index] = /^([a-y])(\d+)$/.exec(ref) ?? [];
    const alias = this.alias.get(pane);
    if (index === undefined) return ref;
    if (!alias) return this.declared ? undefined : ref;
    return `${alias.pane}${Number(index) + alias.offset}`;
  }

  private bind(op: Extract<TraceOp, { t: "arg" }>): void {
    this.declared = true;
    const free = this.panes.filter((pane) => kindOf(pane.model.kind) === op.kind && !this.bound.has(pane.id));
    for (const pane of [...free.filter((pane) => pane.title === op.name), ...free]) {
      const offset = op.labels ? offsetOf(op.labels, pane) : 0;
      if (offset === undefined) continue;
      this.bound.add(pane.id);
      this.alias.set(op.pane, { pane: pane.id, offset });
      return;
    }
  }

  private setNote(name: string, ref: string, value: string): void {
    const current = this.notes[name]?.[ref] ?? "";
    if (current === value) return;
    if (!this.owned.notes.has(name)) {
      this.notes = { ...this.notes, [name]: { ...(this.notes[name] ?? {}) } };
      this.owned.notes.add(name);
    }
    const bag = this.notes[name]!;
    if (value === "") delete bag[ref];
    else bag[ref] = value;
    this.note = name;
    this.changed = true;
  }

  private mutable(): WorkTopology {
    this.layoutDirty = true;
    this.changed = true;
    if (this.work) return this.work;
    const work: WorkTopology = {
      order: [...this.topology.order],
      nodes: { ...this.topology.nodes },
      links: { ...this.topology.links },
      deleted: new Set(this.topology.deleted),
    };
    this.work = work;
    this.topology = work;
    return work;
  }

  private revive(ref: string): void {
    if (this.topology.deleted.has(ref)) this.mutable().deleted.delete(ref);
  }

  private reviveFrom(ref: string): Set<string> {
    const seen = new Set<string>();
    const stack = [ref];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      const node = this.topology.nodes[id];
      if (!node || seen.has(id)) continue;
      seen.add(id);
      this.revive(id);
      stack.push(...childrenOf(node.kind, this.topology.links[id]));
    }
    return seen;
  }

  private setCurrent(ref: string | undefined): void {
    if (this.current === ref) return;
    this.current = ref;
    this.changed = true;
  }

  private addVisit(ref: string): void {
    if (this.visitedSet.has(ref)) return;
    if (!this.owned.visited) {
      this.visited = [...this.visited];
      this.owned.visited = true;
    }
    this.visited.push(ref);
    this.visitedSet.add(ref);
    this.changed = true;
  }

  private removeVisit(ref: string): void {
    if (!this.visitedSet.has(ref)) return;
    this.visited = this.visited.filter((id) => id !== ref);
    this.owned.visited = true;
    this.visitedSet.delete(ref);
    this.changed = true;
  }

  private editFrontier(edit: (list: string[]) => string[]): void {
    const next = edit(this.frontier);
    if (sameIds(next, this.frontier)) return;
    this.frontier = next;
    this.changed = true;
  }

  private editPointers(name: string, to: string | null): void {
    if (to === null ? !(name in this.pointers) : this.pointers[name] === to) return;
    if (!this.owned.pointers) {
      this.pointers = { ...this.pointers };
      this.owned.pointers = true;
    }
    if (to === null) delete this.pointers[name];
    else this.pointers[name] = to;
    if (to !== null && this.mover !== name) [this.source, this.mover] = [name === this.source ? undefined : this.mover, name];
    else if (to === null && this.mover === name) this.source = this.mover = undefined;
    this.changed = true;
  }

  private setLabel(ref: string, label: string): void {
    const now = this.labels[ref] ?? this.topology.nodes[ref]?.label ?? this.cellLabel(ref);
    if (now === label) return;
    if (!this.owned.labels) {
      this.labels = { ...this.labels };
      this.owned.labels = true;
    }
    this.labels[ref] = label;
    this.changed = true;
  }

  apply(raw: TraceOp): void {
    const op = this.resolved(raw);
    if (!op) return;
    switch (op.t) {
      case "visit":
        if (!this.known(op.ref)) return;
        this.revive(op.ref);
        this.addVisit(op.ref);
        return;
      case "unvisit":
        this.removeVisit(op.ref);
        return;
      case "value":
        if (!this.known(op.ref)) return;
        this.revive(op.ref);
        this.setLabel(op.ref, op.label);
        return;
      case "link":
        this.link(op.ref, op.side, op.to);
        return;
      case "children":
        this.setChildren(op.ref, op.to);
        return;
      case "alloc": {
        if (this.topology.nodes[op.ref]) return;
        const topology = this.mutable();
        topology.order.push(op.ref);
        topology.nodes[op.ref] = { id: op.ref, kind: op.kind, label: op.label, root: false };
        topology.links[op.ref] = {};
        return;
      }
      case "pointer":
        if (op.to === null) {
          if (op.name === null) return;
          const was = this.pointers[op.name];
          this.editPointers(op.name, null);
          if (was !== undefined && was === this.current && !Object.values(this.pointers).includes(was)) this.setCurrent(undefined);
          return;
        }
        if (!this.known(op.to)) return;
        this.revive(op.to);
        if (op.name !== null) this.editPointers(op.name, op.to);
        this.setCurrent(op.to);
        return;
      case "front":
        if (!this.known(op.ref)) return;
        this.editFrontier((list) => {
          if (op.add) return list.includes(op.ref) ? list : [...list, op.ref];
          return list.filter((id) => id !== op.ref);
        });
        return;
      case "frontier":
        this.editFrontier(() => [...new Set(op.refs.filter((ref) => this.known(ref)))]);
        return;
      case "del":
        if (!this.isNode(op.ref) || this.topology.deleted.has(op.ref)) return;
        this.mutable().deleted.add(op.ref);
        return;
      case "result":
        this.result(op.ref);
        return;
      case "arg":
        this.bind(op);
        return;
      case "note":
        if (this.isNode(op.ref)) this.setNote(op.name, op.ref, op.value);
        return;
      case "clear":
        this.setCurrent(undefined);
        if (this.visited.length > 0) {
          this.visited = [];
          this.visitedSet = new Set();
          this.changed = true;
        }
        this.editFrontier(() => []);
        for (const name of Object.keys(this.pointers)) this.editPointers(name, null);
        return;
    }
  }

  private resolved(op: TraceOp): TraceOp | undefined {
    switch (op.t) {
      case "visit":
      case "unvisit":
      case "value":
      case "front":
      case "del":
      case "note": {
        const ref = this.resolve(op.ref);
        return ref === undefined ? undefined : { ...op, ref };
      }
      case "pointer": {
        if (op.to === null) return op;
        const to = this.resolve(op.to);
        return to === undefined ? undefined : { ...op, to };
      }
      case "frontier":
        return { ...op, refs: op.refs.flatMap((ref) => this.resolve(ref) ?? []) };
      case "link": {
        const ref = this.resolve(op.ref);
        const to = op.to === null ? null : this.resolve(op.to);
        return ref === undefined || to === undefined ? undefined : { ...op, ref, to };
      }
      case "children": {
        const ref = this.resolve(op.ref);
        return ref === undefined ? undefined : { ...op, ref, to: op.to.flatMap((to) => this.resolve(to) ?? []) };
      }
      case "result": {
        const ref = op.ref === null ? null : this.resolve(op.ref);
        return ref === undefined ? undefined : { ...op, ref };
      }
      default:
        return op;
    }
  }

  private link(ref: string, side: "<" | ">", to: Ref): void {
    const node = this.topology.nodes[ref];
    if (!node) return;
    if (to !== null && !this.isNode(to)) return;
    const field = linkField(node.kind, side);
    if (!field) return;
    this.revive(ref);
    if (to !== null) this.reviveFrom(to);
    const current = this.topology.links[ref]?.[field];
    if ((current ?? null) === to) return;
    const topology = this.mutable();
    const entry = { ...(topology.links[ref] ?? {}) };
    if (to === null) delete entry[field];
    else entry[field] = to;
    topology.links[ref] = entry;
  }

  private setChildren(ref: string, to: readonly string[]): void {
    if (this.topology.nodes[ref]?.kind !== "nary") return;
    const children = to.filter((id) => this.topology.nodes[id]?.kind === "nary");
    this.revive(ref);
    for (const id of children) this.reviveFrom(id);
    if (sameIds(children, this.topology.links[ref]?.children ?? [])) return;
    const topology = this.mutable();
    topology.links[ref] = { ...(topology.links[ref] ?? {}), children };
  }

  private result(ref: Ref): void {
    let reached = new Set<string>();
    if (ref !== null) {
      if (!this.topology.nodes[ref]) return;
      reached = this.reviveFrom(ref);
      this.setCurrent(ref);
    }
    const dimmed = visibleIds(this.topology).filter((id) => !reached.has(id));
    if (sameIds(dimmed, this.dimmed)) return;
    this.dimmed = dimmed;
    this.changed = true;
  }
}

function offsetOf(labels: readonly string[], pane: Pane): number | undefined {
  const nodes = pane.model.nodes.map((node) => node.label.slice(0, MAX_LABEL).replace(/[\t-\r ,|\u{E000}]/gu, "_"));
  for (let start = 0; start + labels.length <= nodes.length; start += 1) {
    if (labels.every((label, i) => nodes[start + i] === label)) return start;
  }
  return undefined;
}

export function buildTrace(wire: string, panes: readonly Pane[]): Trace {
  if (!wire) return EMPTY_TRACE;
  const initial = initialTopology(panes);
  const auto = traceLines(wire)[0];
  const steps = auto !== undefined ? parseAutoLine(auto) : manualSteps(wire, panes, initial);
  if (steps.length === 0) return EMPTY_TRACE;

  const player = new Player(panes, initial);
  const frames: TraceFrame[] = [player.frame()];
  let truncated = false;
  for (const step of steps) {
    if (step === "~") {
      truncated = true;
      break;
    }
    for (const op of step) player.apply(op);
    if (!player.dirty) continue;
    if (frames.length >= MAX_TRACE_FRAMES) {
      truncated = true;
      break;
    }
    frames.push(player.frame());
  }
  if (frames.length === 1 && !truncated) return EMPTY_TRACE;
  return { frames, truncated };
}
