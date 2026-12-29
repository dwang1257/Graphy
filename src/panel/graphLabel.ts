import { KIND_LABELS, visibleNodeCount, type Pane } from "../core/types.js";

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function paneLabel(pane: Pane): string {
  const { model } = pane;
  const kind = model.kind === "graph"
    ? KIND_LABELS[model.directed ? "directed-graph" : "undirected-graph"]
    : KIND_LABELS[model.kind];
  if (model.matrix) {
    const rows = model.matrix.rows.length;
    const cols = model.matrix.rows[0]?.length ?? 0;
    return `${kind}, ${count(rows, "row")} by ${count(cols, "column")}`;
  }
  return `${kind}, ${count(visibleNodeCount(model), "node")}`;
}

export function graphLabel(panes: readonly Pane[]): string {
  if (panes.length === 1 && panes[0]) return paneLabel(panes[0]);
  return panes.map((pane) => `${pane.title}: ${paneLabel(pane)}`).join("; ");
}
