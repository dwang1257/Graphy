import type { GEdge, GNode, GraphModel, MatrixData } from "../types.js";
import { edgeIds, gridPaneOf } from "../scene.js";
import type { Layout } from "../../settings/schema.js";
import { PLACEHOLDER as paint } from "./paintRoles.js";

const GRID_MEASURE_FONT = "Verdana";
const FONT = "Inter Tight";
const FONT_SIZE = 16;
const PEN_WIDTH = 1.4;

export interface EmitOptions {
  layout: Layout;
}

export function emitDot(model: GraphModel, options: EmitOptions): string {
  const { layout } = options;
  const keyword = model.directed ? "digraph" : "graph";
  const lines = [
    `${keyword} G {`,
    `  graph [${attrs({
      bgcolor: "transparent",
      rankdir: "TB",
      splines: model.engine ? "line" : "spline",
      nodesep: 0.35,
      ranksep: 0.45,
      fontname: FONT,
      ordering: model.kind === "binary-tree" || model.kind === "nary-tree" ? "out" : undefined,
      layout: model.engine,
      overlap: model.engine ? "false" : undefined,
      pack: model.engine ? "true" : undefined,
      pad: 0.2,
    })}];`,
    `  node [${attrs({
      shape: layout.nodeShape,
      style: "filled",
      fillcolor: paint.nodeFill,
      color: paint.nodeStroke,
      fontcolor: paint.nodeInk,
      fontname: FONT,
      fontsize: FONT_SIZE,
      penwidth: PEN_WIDTH,
      margin: 0.04,
    })}];`,
    `  edge [${attrs({
      color: paint.edge,
      fontcolor: paint.edgeText,
      fontname: FONT,
      fontsize: FONT_SIZE - 2,
      penwidth: PEN_WIDTH,
      style: layout.edgeStyle,
      arrowsize: 0.7,
      dir: model.directed && layout.showArrowheads ? undefined : "none",
    })}];`,
  ];

  if (model.nodes.length === 0) {
    lines.push(`  empty [${attrs({
      shape: "plaintext",
      style: "",
      label: "∅",
      fontcolor: paint.terminal,
      fontsize: FONT_SIZE + 2,
    })}];`);
  }
  const ranked = new Set(model.ranks.flatMap((group) => group.ids));
  for (const node of model.nodes) lines.push(`  ${nodeLine(node, options, ranked.has(node.id))}`);
  const shared = sharedLabels(model.edges);
  const ids = edgeIds(model.edges);
  model.edges.forEach((edge, i) => lines.push(`  ${edgeLine(edge, ids[i]!, model.directed, options, shared.has(edge))}`));
  for (const group of model.ranks) {
    if (group.ids.length >= 2) lines.push(`  { rank=same; ${group.ids.map(id).join(" ")} }`);
  }

  lines.push("}");
  return lines.join("\n");
}

function nodeLine(node: GNode, options: EmitOptions, ranked: boolean): string {
  const { layout } = options;
  if (node.matrix) {
    return `${id(node.id)} [${attrs({ shape: "plaintext", style: "", fontname: GRID_MEASURE_FONT, label: html(matrixTable(node.matrix, gridPaneOf(node.id) ?? "a")) })}];`;
  }
  const base: Record<string, string | number | undefined> = { label: node.label };
  switch (node.role) {
    case "root":
      Object.assign(base, {
        fillcolor: paint.rootFill,
        color: paint.rootStroke,
        fontcolor: paint.rootInk,
      });
      break;
    case "spine":
      Object.assign(base, { label: "", shape: "point", width: 0.001, height: 0.001, style: "invis" });
      break;
    case "null":
      Object.assign(
        base,
        { label: "", shape: "point", width: 0.09 },
        layout.showNullChildren
          ? { color: paint.terminal, fillcolor: paint.terminal, penwidth: 1 }
          : { style: "invis" },
      );
      break;
    case "title":
      Object.assign(base, {
        shape: "plaintext",
        style: "",
        fontcolor: paint.edgeText,
        fontsize: FONT_SIZE - 3,
        height: 0,
        margin: 0,
      }, ranked ? { width: 0 } : { fixedsize: "true" });
      break;
    case "terminal":
      Object.assign(base, {
        shape: "plaintext",
        style: "",
        fontcolor: paint.terminal,
        fontsize: FONT_SIZE + 2,
        width: 0,
        height: 0,
        margin: 0,
      });
      break;
  }
  return `${id(node.id)} [${attrs(base)}];`;
}

function sharedLabels(edges: readonly GEdge[]): Set<GEdge> {
  const pair = (edge: GEdge): string => [edge.from, edge.to].sort().join(" ");
  const counts = new Map<string, number>();
  for (const edge of edges) if (edge.label) counts.set(pair(edge), (counts.get(pair(edge)) ?? 0) + 1);
  return new Set(edges.filter((edge) => edge.label && (counts.get(pair(edge)) ?? 0) > 1));
}

function edgeLine(edge: GEdge, edgeId: string, directed: boolean, { layout }: EmitOptions, padded: boolean): string {
  const base: Record<string, string | number | undefined> = { id: edgeId, label: padded ? ` ${edge.label} ` : edge.label };
  if ("constraint" in edge && edge.constraint === false) base.constraint = "false";
  if (edge.undirected && directed) base.dir = "none";
  else if (edge.both && directed && layout.showArrowheads) base.dir = "both";
  if (edge.role === "spine") Object.assign(base, { style: "invis", weight: 10 });
  else if (edge.role === "null") {
    Object.assign(base, layout.showNullChildren
      ? { style: "dotted", color: paint.terminal, penwidth: 1, arrowhead: "none" }
      : { style: "invis" });
  } else if (edge.role === "random") {
    Object.assign(base, {
      color: paint.terminal,
      style: "dashed",
      penwidth: 1,
      arrowsize: 0.55,
      constraint: "false",
    }, edge.from === edge.to ? { tailport: "n", headport: "n" } : {});
  } else if (edge.role === "cycle") {
    Object.assign(base, {
      color: paint.cycle,
      fontcolor: paint.cycle,
      style: "solid",
      penwidth: PEN_WIDTH + 0.4,
      constraint: "false",
    });
  }
  return `${id(edge.from)} ${directed ? "->" : "--"} ${id(edge.to)} [${attrs(base)}];`;
}

function matrixTable(matrix: MatrixData, pane: string): string {
  const cellSize = 26;
  const width = matrix.rows.reduce((w, row) => Math.max(w, row.length), 0);
  const rows: string[] = [];

  if (matrix.showIndices) {
    const header = [`<TD BORDER="0"></TD>`, ...Array.from({ length: width }, (_, c) => gutter(String(c)))];
    rows.push(`<TR>${header.join("")}</TR>`);
  }

  matrix.rows.forEach((row, r) => {
    const tds = matrix.showIndices ? [gutter(String(r))] : [];
    for (let c = 0; c < width; c += 1) {
      const cell = row[c];
      if (!cell) {
        tds.push(`<TD BORDER="0"></TD>`);
        continue;
      }
      const fill = cell.filled ? paint.cellFill : paint.cellEmptyFill;
      tds.push(
        `<TD HREF="graphy://cell/${pane}/${r}/${c}" BGCOLOR="${fill}" WIDTH="${cellSize}" HEIGHT="${cellSize}" ALIGN="CENTER">` +
        `<FONT COLOR="${paint.cellText}" POINT-SIZE="${FONT_SIZE}">${htmlText(cell.text)}</FONT></TD>`,
      );
    }
    rows.push(`<TR>${tds.join("")}</TR>`);
  });

  return `<TABLE BORDER="0" CELLBORDER="1" CELLSPACING="0" CELLPADDING="2" COLOR="${paint.cellStroke}">${rows.join("")}</TABLE>`;
}

function gutter(text: string): string {
  return `<TD BORDER="0"><FONT COLOR="${paint.gutterText}" POINT-SIZE="${FONT_SIZE - 3}">${htmlText(text)}</FONT></TD>`;
}

const RAW = Symbol("raw");
type Raw = { [RAW]: true; text: string };

function html(text: string): Raw {
  return { [RAW]: true, text: `<${text}>` };
}

function attrs(bag: Record<string, string | number | Raw | undefined>): string {
  return Object.entries(bag)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => {
      if (typeof v === "object" && v !== null && RAW in v) return `${k}=${v.text}`;
      if (typeof v === "number") return `${k}=${v}`;
      return `${k}="${quote(String(v))}"`;
    })
    .join(", ");
}

function quote(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
}

function id(raw: string): string {
  return `"${quote(raw)}"`;
}

function htmlText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
