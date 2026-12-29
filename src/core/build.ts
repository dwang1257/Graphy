import { detectRole, fitsKind, structureKindOf, type Role } from "./detect.js";
import { parseBinaryTree } from "./parse/binaryTree.js";
import { parseLinkedLists } from "./parse/linkedList.js";
import { parseMatrix } from "./parse/matrix.js";
import { COUNT_NAMES, isDirectedGraph, parseGraph, type GraphOptions } from "./parse/graph.js";
import { parseRandomList } from "./parse/randomList.js";
import { parseNaryTree } from "./parse/naryTree.js";
import { isArray, isNestedArray, parseInputResult, type LCValue } from "./parse/value.js";
import { limitCopy } from "./limits.js";
import { isOpaque, type SigParam, type Signature } from "./signature.js";
import { KIND_LABELS, paneId, visibleNodeCount, type GraphModel, type KindChoice, type ParseResult, type StructureKind } from "./types.js";

export interface BuildOptions {
  override?: StructureKind;
  kinds?: ReadonlyArray<KindChoice | undefined>;
  showIndices?: boolean;
}

export function buildPanes(
  input: string,
  signature: Signature | null,
  options: BuildOptions = {},
): ParseResult {
  const parsed = parseInputResult(input);
  const result: ParseResult = { panes: [], failures: [], detected: [] };
  if (isOpaque(signature)) {
    result.failures.push({ paramName: "input", reason: "This problem has no tree, list, grid or graph to draw." });
    return result;
  }
  if (parsed.error) {
    result.failures.push({ paramName: "input", reason: parsed.error });
    return result;
  }
  const values = parsed.values;
  if (values.length === 0) return result;

  const roles = values.map((value, i) => roleAt(values, i, signature));
  const cycleValue = values.find((_, i) => roles[i]?.kind === "cycle-pos");
  let cyclePos = typeof cycleValue === "number" ? cycleValue : undefined;
  const count = countOf(values, signature);
  result.detected = roles.map((role, i) => detectedKindFor(structureKindOf(role), values[i] ?? null, signature?.params[i], i, count));

  values.forEach((value, i) => {
    const id = paneId(i);
    const title = signature?.params[i]?.name ?? `arg ${i + 1}`;
    const choice = options.kinds?.[i];
    if (!id || choice === "none") return;
    const override = options.override && isArray(value) ? options.override : undefined;
    const kind = choice ?? override ?? result.detected[i];
    if (!kind) return;
    const graph = graphOptions(signature?.params[i], title, count);
    if (!fitsKind(kind, value, graph)) {
      result.failures.push({ paramName: title, reason: `${title} is not a valid ${KIND_LABELS[kind].toLowerCase()}.` });
      return;
    }
    try {
      const pos = kind === "linked-list" && !isNestedArray(value) ? cyclePos : undefined;
      const model = modelFor(kind, value, title, id, pos, options.showIndices !== false, graph);
      const tooLarge = limitCopy(title, model.matrix ? "cell" : "node", visibleNodeCount(model))
        ?? limitCopy(title, "edge", model.kind === "graph" ? model.edges.length : 0);
      if (tooLarge) {
        result.failures.push({ paramName: title, reason: tooLarge });
        return;
      }
      result.panes.push({ id, title, model });
      if (pos !== undefined) cyclePos = undefined;
    } catch (error) {
      result.failures.push({ paramName: title, reason: error instanceof Error ? error.message : String(error) });
    }
  });

  if (result.panes.length === 0 && result.failures.length === 0) {
    result.failures.push({ paramName: "input", reason: nothingDrawnCopy(values, signature) });
  }
  return result;
}

function nothingDrawnCopy(values: readonly LCValue[], signature: Signature | null): string {
  if (values.some(isArray)) return "Choose a data structure from the dropdown.";
  const missing = signature?.params[values.length];
  if (missing) return `${missing.name} is empty.`;
  for (const [i, param] of (signature?.params ?? []).entries()) {
    const expected = structureKindOf(detectRole(param, [0]));
    if (expected && values[i] !== null) return `${param.name} is not a valid ${KIND_LABELS[expected].toLowerCase()}.`;
  }
  return "This input has no tree, list, grid or graph to draw.";
}

export function detectKinds(values: readonly string[], signature: Signature | null): Array<StructureKind | undefined> {
  const parsedValues = values.map((raw) => {
    const parsed = parseInputResult(raw);
    return !parsed.error && parsed.values.length === 1 ? parsed.values[0] ?? null : null;
  });
  const count = countOf(parsedValues, signature);
  return parsedValues.map((value, i) =>
    detectedKindFor(structureKindOf(detectRole(signature?.params[i], value)), value, signature?.params[i], i, count),
  );
}

function detectedKindFor(
  kind: StructureKind | undefined,
  value: LCValue,
  param: SigParam | undefined,
  index: number,
  count: number | undefined,
): StructureKind | undefined {
  if (kind !== "graph") return kind;
  const options = graphOptions(param, param?.name ?? `arg ${index + 1}`, count);
  return isDirectedGraph(value, options) ? "directed-graph" : "undirected-graph";
}

function roleAt(values: readonly LCValue[], i: number, signature: Signature | null): Role {
  const param = signature?.params[i];
  const value = values[i] ?? null;
  const previous = values[i - 1];
  if (
    !param
    && i === values.length - 1
    && Number.isInteger(value)
    && previous !== undefined
    && detectRole(signature?.params[i - 1], previous).kind === "linked-list"
  ) return { kind: "cycle-pos" };
  return detectRole(param, value);
}

function countOf(values: readonly LCValue[], signature: Signature | null): number | undefined {
  const index = signature?.params.findIndex((param) => (COUNT_NAMES as readonly string[]).includes(param.name)) ?? -1;
  const value = values[index];
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function graphOptions(param: SigParam | undefined, title: string, count: number | undefined): GraphOptions {
  return { title, name: param?.name, type: param?.type, count };
}

function modelFor(
  kind: StructureKind,
  value: LCValue,
  title: string,
  id: string,
  cyclePos: number | undefined,
  showIndices: boolean,
  graph: GraphOptions,
): GraphModel {
  switch (kind) {
    case "binary-tree":
      return parseBinaryTree(value, title, id);
    case "nary-tree":
      return parseNaryTree(value, title, id);
    case "linked-list":
      return parseLinkedLists(isNestedArray(value) ? value : [value], { cyclePos, title }, id);
    case "matrix":
      return parseMatrix(value, title, showIndices);
    case "random-list":
      return parseRandomList(value, title, id);
    case "graph":
      return parseGraph(value, id, graph);
    case "directed-graph":
      return parseGraph(value, id, { ...graph, directed: true });
    case "undirected-graph":
      return parseGraph(value, id, { ...graph, directed: false });
  }
}
