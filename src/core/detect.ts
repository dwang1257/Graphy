import { isGraphKind, isStructureKind, type StructureKind } from "./types.js";
import { OPAQUE_TYPE, type SigParam } from "./signature.js";
import { isArray, isNestedArray, isStringGrid, type LCValue } from "./parse/value.js";
import { GRAPH_NAMES, NODE_TYPE, graphForm, isAdjacencyList, type GraphOptions } from "./parse/graph.js";
import { MATRIX_NAMES } from "./parse/matrix.js";
import { isRandomList } from "./parse/randomList.js";
import { isNaryTree } from "./parse/naryTree.js";

export type Role =
  | { kind: StructureKind }
  | { kind: "cycle-pos" }
  | { kind: "ignore" };

const TYPE_RULES: Array<[RegExp, StructureKind]> = [
  [/\bTreeNode\b/, "binary-tree"],
  [/\bListNode\b/, "linked-list"],
];

const NAME_RULES: Array<[Set<string>, Role]> = [
  [set("root root1 root2 subRoot p q original cloned target"), { kind: "binary-tree" }],
  [set("head headA headB l1 l2 l3 list1 list2 list3 list"), { kind: "linked-list" }],
  [new Set<string>(MATRIX_NAMES), { kind: "matrix" }],
  [new Set<string>(GRAPH_NAMES), { kind: "graph" }],
  [set("pos"), { kind: "cycle-pos" }],
  [set("trips bookings queries"), { kind: "ignore" }],
];

const IGNORE: Role = { kind: "ignore" };

function set(words: string): Set<string> {
  return new Set(words.split(" "));
}

export function detectRole(param: SigParam | undefined, value: LCValue): Role {
  if (param) {
    if (param.type === OPAQUE_TYPE) return IGNORE;
    if (isRandomListParam(param, value)) return { kind: "random-list" };
    if (isNaryParam(param, value)) return { kind: "nary-tree" };
    for (const [pattern, kind] of TYPE_RULES) {
      if (pattern.test(param.type)) return isArray(value) && fitsKind(kind, value) ? { kind } : IGNORE;
    }
    const node = NODE_TYPE.test(param.type);
    const nodeGraph = node && isNodeGraph(value);
    if (node && isArray(value) && value.some(isArray)) return nodeGraph ? { kind: "graph" } : IGNORE;
    const scalar = isScalarType(param.type);
    for (const [names, role] of NAME_RULES) {
      if (!names.has(param.name)) continue;
      if (!isStructureKind(role.kind)) return role;
      if (scalar || !isArray(value)) return IGNORE;
      if (role.kind === "matrix" && typeof value[0] === "string" && !isStringGrid(value)) return IGNORE;
      if (role.kind === "graph" && value.length > 0 && !graphForm(value, param)) break;
      return fitsKind(role.kind, value) ? role : IGNORE;
    }
    if (nodeGraph) return { kind: "graph" };
    if (scalar || node) return IGNORE;
  }
  return fromShape(value);
}

export function structureKindOf(role: Role): StructureKind | undefined {
  return isStructureKind(role.kind) ? role.kind : undefined;
}

const SCALAR_TYPE = /^(int|long|double|float|bool|boolean|char|string|str|number|integer|character|Integer|Long|Double|Boolean|Character|String|i32|i64|f64)$/;

export function isScalarType(type: string): boolean {
  const bare = type.replace(/^Optional\[|\]$/g, "").replace(/[*&\s]/g, "").replace(/\|null$/, "");
  return SCALAR_TYPE.test(bare);
}

export function fitsKind(kind: StructureKind, value: LCValue, graph: GraphOptions = {}): boolean {
  if (value === null) return true;
  if (isGraphKind(kind)) return graphForm(value, graph) !== undefined;
  if (kind === "random-list") return isRandomList(value);
  if (kind === "nary-tree") return isNaryTree(value);
  if (!isArray(value)) return false;
  if (kind === "binary-tree") return !value.some(isArray);
  if (kind === "linked-list") return (isNestedArray(value) ? value : [value]).every((list) => list.every((v) => v !== null && !isArray(v)));
  return true;
}

function isRandomListParam(param: SigParam, value: LCValue): boolean {
  return param.random === true && (param.type === "" || NODE_TYPE.test(param.type)) && isRandomList(value);
}

function isNaryParam(param: SigParam, value: LCValue): boolean {
  return param.nary === true && !/TreeNode|ListNode/.test(param.type) && isNaryTree(value);
}

function isNodeGraph(value: LCValue): boolean {
  return isArray(value) && value.every((row, i) => isArray(row) && row.every((v) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= value.length && v !== i + 1));
}

function fromShape(value: LCValue): Role {
  if (!isArray(value)) return IGNORE;
  if (isNestedArray(value)) {
    const widths = new Set(value.map((row) => row.length));
    if (widths.size === 1) return (value[0]?.length ?? 0) > 2 ? { kind: "matrix" } : IGNORE;
    return isAdjacencyList(value) ? { kind: "graph" } : IGNORE;
  }
  if (value.some((v) => v === null)) return { kind: "binary-tree" };
  return IGNORE;
}
