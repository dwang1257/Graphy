import { derivedIds, edgeIds, edgeKey, reversedKey, sceneModel, terminalId, visibleIds, type LooseEdge, type SceneNode, type SceneOptions, type SceneTopology } from "./scene.js";
import type { EdgeRole, GEdge, GraphModel, Links, Pane } from "./types.js";

export interface LayoutSegment {
  first: number;
  last: number;
  skeleton: SceneTopology;
  extras: readonly GEdge[];
  paired: ReadonlySet<string>;
  ended: ReadonlySet<string>;
}

export interface LayoutPlan {
  segments: readonly LayoutSegment[];
  segmentAt: readonly number[];
}

export interface UnionModel {
  model: GraphModel;
  dynamic: ReadonlySet<string>;
  edges: ReadonlyMap<string, GEdge>;
}

export interface FrameEdge {
  reversed: boolean;
  role: EdgeRole;
}

export interface FrameView {
  nodes: ReadonlySet<string>;
  edges: ReadonlyMap<string, FrameEdge>;
}

type Field = "left" | "right" | "next" | "random" | "children";

interface Relation {
  from: string;
  field: Field;
  to: string;
}

function relationsOf(topology: SceneTopology, visible: ReadonlySet<string>, id: string): Relation[] {
  const node = topology.nodes[id];
  const links = topology.links[id];
  if (!node || !links) return [];
  const out: Relation[] = [];
  const add = (field: Field, to: string | undefined, sameKind = true): void => {
    if (to === undefined || !visible.has(to)) return;
    if (sameKind && topology.nodes[to]?.kind !== node.kind) return;
    out.push({ from: id, field, to });
  };
  if (node.kind === "tree") {
    add("left", links.left);
    add("right", links.right);
  } else if (node.kind === "nary") {
    for (const child of links.children ?? []) add("children", child);
  } else {
    add("next", links.next);
  }
  add("random", links.random, false);
  return out;
}

function classOf(field: Field): "s" | "r" {
  return field === "random" ? "r" : "s";
}

function pairOf(cls: string, a: string, b: string): string {
  return a < b ? `${cls}:${a}|${b}` : `${cls}:${b}|${a}`;
}

function owner(relation: Relation): string {
  return `${relation.from}|${relation.field}`;
}

class SegmentBuilder {
  private readonly order: string[] = [];
  private readonly nodes: Record<string, SceneNode> = {};
  private readonly links: Links = {};
  private readonly owners = new Map<string, Set<string>>();
  private readonly incoming = new Set<string>();
  private readonly extras = new Map<string, GEdge>();
  private readonly paired = new Set<string>();
  private readonly ended = new Set<string>();

  constructor(readonly first: number, base: SceneTopology) {
    const visible = new Set(visibleIds(base));
    for (const id of visible) {
      const links = base.links[id] ?? {};
      this.order.push(id);
      this.nodes[id] = base.nodes[id]!;
      this.links[id] = links.children ? { ...links, children: [...links.children] } : { ...links };
    }
    const relations = [...visible].flatMap((id) => relationsOf(base, visible, id));
    for (const relation of relations) this.own(relation);
    for (const id of visible) {
      if (base.nodes[id]?.kind === "list") this.incoming.add(id);
    }
    this.pair(relations);
    this.markEnds(base, visible);
  }

  accepts(topology: SceneTopology): boolean {
    const visible = new Set(visibleIds(topology));
    for (const id of visible) {
      const children = relationsOf(topology, visible, id).filter((relation) => relation.field !== "next" && relation.field !== "random");
      for (const relation of children) {
        const owners = this.owners.get(relation.to);
        if (owners && !owners.has(owner(relation))) return false;
        if (relation.field === "children") continue;
        const slot = this.links[relation.from]?.[relation.field];
        if (slot !== undefined && slot !== relation.to && this.nodes[slot] !== undefined) return false;
      }
      const known = this.links[id]?.children ?? [];
      const at = children.filter((relation) => relation.field === "children").map((relation) => known.indexOf(relation.to)).filter((index) => index >= 0);
      if (at.some((index, i) => i > 0 && index < at[i - 1]!)) return false;
    }
    return true;
  }

  absorb(topology: SceneTopology): void {
    const visible = new Set(visibleIds(topology));
    const relations: Relation[] = [];
    for (const id of visible) {
      if (!this.nodes[id]) {
        this.order.push(id);
        this.nodes[id] = topology.nodes[id]!;
        this.links[id] = {};
      }
      relations.push(...relationsOf(topology, visible, id));
    }
    for (const relation of relations) this.link(relation);
    this.mergeChildren(topology, visible);
    this.pair(relations);
    this.markEnds(topology, visible);
  }

  finish(last: number): LayoutSegment {
    return {
      first: this.first,
      last,
      skeleton: { order: this.order, nodes: this.nodes, links: this.links, deleted: new Set() },
      extras: [...this.extras.values()],
      paired: this.paired,
      ended: this.ended,
    };
  }

  private markEnds(topology: SceneTopology, visible: ReadonlySet<string>): void {
    for (const id of visible) {
      if (topology.nodes[id]?.kind === "list" && topology.links[id]?.next === undefined) this.ended.add(id);
    }
  }

  private own(relation: Relation): void {
    if (relation.field === "random") return;
    if (relation.field === "next") {
      this.incoming.add(relation.to);
      return;
    }
    const owners = this.owners.get(relation.to) ?? new Set<string>();
    owners.add(owner(relation));
    this.owners.set(relation.to, owners);
  }

  private pair(relations: readonly Relation[]): void {
    const keys = new Set(relations.map((relation) => `${classOf(relation.field)}:${relation.from}>${relation.to}`));
    for (const relation of relations) {
      const cls = classOf(relation.field);
      if (relation.from !== relation.to && keys.has(`${cls}:${relation.to}>${relation.from}`)) this.paired.add(pairOf(cls, relation.from, relation.to));
    }
  }

  private link(relation: Relation): void {
    const { from, field, to } = relation;
    const links = this.links[from]!;
    if (field === "children") return;
    const current = links[field];
    if (current === to) return;
    const free = current === undefined || this.nodes[current] === undefined;
    if (field === "left" || field === "right") {
      links[field] = to;
      this.own(relation);
      return;
    }
    if (free && (field === "random" || !this.incoming.has(to))) {
      links[field] = to;
      this.own(relation);
      return;
    }
    const role: EdgeRole = field === "random" ? "random" : "normal";
    const key = edgeKey({ from, to, role });
    if (!this.extras.has(key)) this.extras.set(key, { from, to, role });
  }

  private mergeChildren(topology: SceneTopology, visible: ReadonlySet<string>): void {
    for (const id of visible) {
      const children = relationsOf(topology, visible, id).filter((relation) => relation.field === "children");
      if (children.length === 0) continue;
      const known = [...(this.links[id]?.children ?? [])];
      let cursor = 0;
      for (const relation of children) {
        const at = known.indexOf(relation.to);
        if (at >= 0) {
          cursor = at + 1;
          continue;
        }
        known.splice(cursor, 0, relation.to);
        cursor += 1;
        this.own(relation);
      }
      this.links[id] = { ...this.links[id], children: known };
    }
  }
}

export function planLayouts(topologies: readonly SceneTopology[]): LayoutPlan {
  const segments: LayoutSegment[] = [];
  const segmentAt: number[] = [];
  let builder: SegmentBuilder | null = null;
  let previous: SceneTopology | undefined;
  for (const [index, topology] of topologies.entries()) {
    if (builder && topology !== previous) {
      if (builder.accepts(topology)) builder.absorb(topology);
      else {
        segments.push(builder.finish(index - 1));
        builder = null;
      }
    }
    builder ??= new SegmentBuilder(index, topology);
    previous = topology;
    segmentAt.push(segments.length);
  }
  if (builder) segments.push(builder.finish(topologies.length - 1));
  return { segments, segmentAt };
}

export function unionModel(panes: readonly Pane[], segment: LayoutSegment, options: SceneOptions): UnionModel {
  const model = sceneModel(panes, segment.skeleton, options);
  const placed = new Set(model.nodes.map((node) => node.id));
  const index = new Map(edgeIds(model.edges).map((id, i) => [id, i]));
  for (const extra of segment.extras) {
    if (!placed.has(extra.from) || !placed.has(extra.to)) continue;
    const key = edgeKey(extra);
    if (index.has(key)) continue;
    const reverse = index.get(reversedKey(extra));
    if (reverse !== undefined && !segment.paired.has(pairOf(key.charAt(0), extra.from, extra.to))) {
      model.edges[reverse] = { ...model.edges[reverse]!, both: true };
      continue;
    }
    index.set(key, model.edges.length);
    const edge: LooseEdge = { ...extra, constraint: false };
    model.edges.push(edge);
  }
  if (options.showTerminal) addLeadTerminals(model, segment);
  const dynamic = new Set<string>();
  for (const id of segment.skeleton.order) {
    dynamic.add(id);
    for (const derived of derivedIds(id)) dynamic.add(derived);
  }
  const ids = edgeIds(model.edges);
  const edges = new Map(ids.map((id, i) => [id, model.edges[i]!]));
  return { model, dynamic, edges };
}

function addLeadTerminals(model: GraphModel, segment: LayoutSegment): void {
  const placed = new Set(model.nodes.map((node) => node.id));
  const roles = new Map(model.nodes.map((node) => [node.id, node.role]));
  for (const rank of model.ranks) {
    const head = rank.ids.find((id) => segment.skeleton.nodes[id]?.kind === "list");
    if (head === undefined || !segment.ended.has(head) || placed.has(terminalId(head))) continue;
    const terminal = terminalId(head);
    model.nodes.push({ id: terminal, label: "∅", role: "terminal" });
    model.edges.push({ from: terminal, to: head, role: "normal", both: true });
    const title = rank.ids[0];
    if (title !== undefined && roles.get(title) === "title") model.edges.push({ from: title, to: terminal, role: "spine" });
    rank.ids.splice(rank.ids.indexOf(head), 0, terminal);
    placed.add(terminal);
  }
}

export function frameView(panes: readonly Pane[], union: UnionModel, topology: SceneTopology, options: SceneOptions): FrameView {
  const model = sceneModel(panes, topology, options);
  const nodes = new Set(model.nodes.map((node) => node.id));
  const edges = new Map<string, FrameEdge>();
  edgeIds(model.edges).forEach((id, i) => {
    const edge = model.edges[i]!;
    if (edge.role === "spine") return;
    if (union.edges.has(id)) {
      edges.set(id, { reversed: false, role: edge.role });
      return;
    }
    const reverse = reversedKey(edge);
    if (union.edges.get(reverse)?.both) edges.set(reverse, { reversed: true, role: edge.role });
  });
  return { nodes, edges };
}
