import { useMemo } from "preact/hooks";
import type { JSX } from "preact";

import type { PaintRole } from "../core/dot/paintRoles.js";
import type { FrameEdge } from "../core/layoutPlan.js";
import { isFilledText } from "../core/parse/matrix.js";
import type { TraceFrame } from "../core/trace.js";
import type { Drawing, DrawnCell, DrawnEdge, DrawnNode, Point, Prim } from "./drawing.js";
import { imageToneFromInk, IMAGE_TONE_ATTR, NODE_OUTLINE, paintTone, type PaintTone } from "./imageInk.js";
import { memo } from "./memo.js";
import { isPaintableNodeShape, NODE_PATTERN_FILL, NODE_PATTERN_ID } from "./nodeBackground.js";
import { resolveColor, type SvgPaint } from "./svgPaint.js";
import { EMPTY_OVERLAY, edgePath, nodeShown, shownEdges, traceOverlay, type EdgePath, type SceneVisibility } from "./traceOverlay.js";

type Swap = (role: PaintRole) => PaintRole;

interface Ink {
  paint: SvgPaint;
  swap?: Swap;
  nodeShape: boolean;
}

function num(value: number): string {
  const text = String(Math.round(value * 100) / 100);
  return text === "-0" ? "0" : text;
}

function pair([x, y]: Point): string {
  return `${num(x)},${num(y)}`;
}

function polygonPoints(points: readonly Point[]): string {
  const first = points[0];
  return [...points, ...(first ? [first] : [])].map(pair).join(" ");
}

function bezierPath(points: readonly Point[], lead: Point | null, trail: Point | null): string {
  const [first, ...rest] = points;
  if (!first) return "";
  const head = lead ? `M${pair(lead)}L${pair(first)}` : `M${pair(first)}`;
  return `${head}C${rest.map(pair).join(" ")}${trail ? `L${pair(trail)}` : ""}`;
}

interface Painted {
  fill?: string;
  stroke?: string;
  "data-graphy-fill"?: string;
  "data-graphy-stroke"?: string;
}

function paintAttrs(prim: Prim, ink: Ink, fillOverride?: PaintRole): Painted {
  const out: Painted = {};
  if (prim.kind === "text") {
    const fill = resolveColor(prim.fill, ink.paint, ink.swap);
    out.fill = ink.paint.nodeImage?.ink ?? fill.value;
    if (fill.role) out["data-graphy-fill"] = fill.role;
    return out;
  }
  const rawFill = prim.kind === "ellipse" || prim.kind === "polygon" ? prim.fill : "none";
  const fill = fillOverride ? { value: ink.paint.colors[fillOverride], role: fillOverride } : resolveColor(rawFill, ink.paint, ink.swap);
  const stroke = resolveColor(prim.stroke, ink.paint, ink.swap);
  out.fill = fill.value;
  out.stroke = stroke.value;
  if (fill.role) out["data-graphy-fill"] = fill.role;
  if (stroke.role) out["data-graphy-stroke"] = stroke.role;
  if (ink.nodeShape && ink.paint.nodeImage && isPaintableNodeShape(prim, fill.value)) {
    out.fill = NODE_PATTERN_FILL;
    out.stroke = NODE_OUTLINE;
  }
  return out;
}

function lineAttrs(prim: Extract<Prim, { width: number }>): { "stroke-width"?: string; "stroke-dasharray"?: string } {
  return {
    ...(prim.width !== 1 ? { "stroke-width": num(prim.width) } : {}),
    ...(prim.dash ? { "stroke-dasharray": prim.dash } : {}),
  };
}

function PrimView({ prim, ink, text, fill }: { prim: Prim; ink: Ink; text?: string | undefined; fill?: PaintRole | undefined }): JSX.Element | null {
  switch (prim.kind) {
    case "ellipse":
      return <ellipse {...paintAttrs(prim, ink, fill)} {...lineAttrs(prim)} cx={num(prim.cx)} cy={num(prim.cy)} rx={num(prim.rx)} ry={num(prim.ry)} />;
    case "polygon":
      return <polygon {...paintAttrs(prim, ink, fill)} {...lineAttrs(prim)} points={polygonPoints(prim.points)} />;
    case "polyline":
      return <polyline {...paintAttrs(prim, ink)} fill="none" {...lineAttrs(prim)} points={prim.points.map(pair).join(" ")} />;
    case "bezier":
      return <path {...paintAttrs(prim, ink)} fill="none" {...lineAttrs(prim)} d={bezierPath(prim.points, null, null)} />;
    case "text":
      return (
        <text text-anchor={prim.anchor} x={num(prim.x)} y={num(prim.y)} font-size={prim.size.toFixed(2)} {...paintAttrs(prim, ink)}>
          {text ?? prim.text}
        </text>
      );
  }
}

function firstFill(prims: readonly Prim[], ink: Ink, fill?: PaintRole): string | null {
  const shape = prims.find((prim) => prim.kind === "ellipse" || prim.kind === "polygon" || prim.kind === "bezier");
  return shape ? paintAttrs(shape, ink, fill).fill ?? null : null;
}

function marks(id: string, state: string | undefined, prims: readonly Prim[], ink: Ink, imageTone: PaintTone | null, fill?: PaintRole): Record<string, string> {
  if (!state) return {};
  return { "data-graphy-id": id, "data-graphy-state": state, "data-graphy-tone": paintTone(firstFill(prims, ink, fill), imageTone) };
}

interface CellProps {
  cell: DrawnCell;
  ink: Ink;
  state: string | undefined;
  label: string | undefined;
  imageTone: PaintTone | null;
}

function CellViewImpl({ cell, ink, state, label, imageTone }: CellProps): JSX.Element {
  const cellRole = label === undefined ? undefined : isFilledText(label) ? "cellFill" : "cellEmptyFill";
  const fillOf = (prim: Prim): PaintRole | undefined => {
    if (!cellRole || prim.kind !== "polygon") return undefined;
    const role = resolveColor(prim.fill, ink.paint).role;
    return role === "cellFill" || role === "cellEmptyFill" ? cellRole : undefined;
  };
  const firstText = cell.prims.findIndex((prim) => prim.kind === "text");
  return (
    <a data-graphy-href={cell.href} {...marks(cell.id, state, cell.prims, ink, imageTone, cell.prims[0] ? fillOf(cell.prims[0]) : undefined)}>
      {cell.prims.map((prim, i) => <PrimView key={i} prim={prim} ink={ink} fill={fillOf(prim)} text={i === firstText ? label : undefined} />)}
    </a>
  );
}

const CellView = memo(CellViewImpl);

interface NodeProps {
  node: DrawnNode;
  paint: SvgPaint;
  hidden: boolean;
  state: string | undefined;
  label: string | undefined;
  imageTone: PaintTone | null;
  cellStates: ReadonlyMap<string, string> | null;
  cellLabels: Readonly<Record<string, string>> | null;
}

function NodeViewImpl({ node, paint, hidden, state, label, imageTone, cellStates, cellLabels }: NodeProps): JSX.Element {
  const ink = useMemo<Ink>(() => ({ paint, nodeShape: true }), [paint]);
  const prims = node.items.filter((item): item is Prim => item.kind !== "cell");
  const firstText = node.items.findIndex((item) => item.kind === "text");
  return (
    <g class="node" data-graphy-title={node.id} data-graphy-hidden={hidden ? "" : undefined} {...marks(node.id, state, prims, ink, imageTone)}>
      {node.items.map((item, i) =>
        item.kind === "cell"
          ? <CellView key={item.id} cell={item} ink={ink} state={cellStates?.get(item.id)} label={cellLabels?.[item.id]} imageTone={imageTone} />
          : <PrimView key={i} prim={item} ink={ink} text={i === firstText ? label : undefined} />)}
    </g>
  );
}

const NodeView = memo(NodeViewImpl);

interface EdgeProps {
  edge: DrawnEdge;
  paint: SvgPaint;
  directed: boolean;
  hidden: boolean;
  reversed: boolean;
  role: FrameEdge["role"] | null;
  active: boolean;
}

function swapFor(role: FrameEdge["role"] | null): Swap | undefined {
  if (role === null) return undefined;
  if (role === "cycle") return (paintRole) => (paintRole === "edge" ? "cycle" : paintRole);
  return (paintRole) => (paintRole === "cycle" ? "edge" : paintRole);
}

function EdgeViewImpl({ edge, paint, directed, hidden, reversed, role, active }: EdgeProps): JSX.Element {
  const ink = useMemo<Ink>(() => ({ paint, swap: swapFor(role), nodeShape: false }), [paint, role]);
  const path: EdgePath = edgePath(edge, reversed);
  const [from, to] = reversed ? [edge.to, edge.from] : [edge.from, edge.to];
  return (
    <g class="edge" data-graphy-title={`${from}${directed ? "->" : "--"}${to}`} data-graphy-hidden={hidden ? "" : undefined} data-graphy-state={active ? "active" : undefined}>
      {path.segments.map((segment, i) => (
        <path key={`b${i}`} {...paintAttrs(segment.prim, ink)} fill="none" {...lineAttrs(segment.prim)} d={bezierPath(segment.points, segment.lead, segment.trail)} />
      ))}
      {edge.body.filter((prim) => prim.kind !== "bezier").map((prim, i) => <PrimView key={`o${i}`} prim={prim} ink={ink} />)}
      {path.arrows.map((prim, i) => <PrimView key={`a${i}`} prim={prim} ink={ink} />)}
      {edge.label.map((prim, i) => <PrimView key={`l${i}`} prim={prim} ink={ink} />)}
    </g>
  );
}

const EdgeView = memo(EdgeViewImpl);

interface Props {
  drawing: Drawing;
  visibility: SceneVisibility | null;
  frame: TraceFrame | null;
  paint: SvgPaint;
}

function SceneSvgImpl({ drawing, visibility, frame, paint }: Props): JSX.Element {
  const edges = useMemo(() => shownEdges(drawing, visibility), [drawing, visibility]);
  const overlay = useMemo(
    () => (frame ? traceOverlay(drawing, frame, edges, visibility) : EMPTY_OVERLAY),
    [drawing, frame, edges, visibility],
  );
  const image = paint.nodeImage;
  const imageTone = image?.ink ? imageToneFromInk(image.ink) : null;
  const labels = frame?.labels ?? null;
  const { width, height, translate } = drawing;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={`${width}pt`}
      height={`${height}pt`}
      viewBox={`0.00 0.00 ${width.toFixed(2)} ${height.toFixed(2)}`}
      {...(imageTone ? { [IMAGE_TONE_ATTR]: imageTone } : {})}
    >
      {image && (
        <defs>
          <pattern id={NODE_PATTERN_ID} patternUnits="objectBoundingBox" patternContentUnits="objectBoundingBox" width="1" height="1">
            <image href={image.url} width="1" height="1" preserveAspectRatio="xMidYMid slice" />
            <rect width="1" height="1" fill="#000000" opacity="0.22" />
          </pattern>
        </defs>
      )}
      <g class="graph" transform={`translate(${num(translate[0])} ${num(translate[1])})`}>
        {drawing.items.map((item) => {
          if (item.kind === "node") {
            const { node } = item;
            const grid = node.items.some((entry) => entry.kind === "cell");
            return (
              <NodeView
                key={`n:${node.id}`}
                node={node}
                paint={paint}
                hidden={!nodeShown(visibility, node.id)}
                state={overlay.states.get(node.id)}
                label={labels?.[node.id]}
                imageTone={imageTone}
                cellStates={grid ? overlay.states : null}
                cellLabels={grid ? labels : null}
              />
            );
          }
          const { edge } = item;
          const shown = edges.get(edge.id);
          return (
            <EdgeView
              key={`e:${edge.id}`}
              edge={edge}
              paint={paint}
              directed={drawing.directed}
              hidden={!shown}
              reversed={shown?.reversed ?? false}
              role={shown?.role ?? null}
              active={overlay.active.has(edge.id)}
            />
          );
        })}
        {overlay.badges.map((badge) => (
          <text key={badge.key} class={badge.className} x={num(badge.x)} y={num(badge.y)} text-anchor={badge.anchor}>
            {badge.text}
            {badge.title !== null && <title>{badge.title}</title>}
          </text>
        ))}
      </g>
    </svg>
  );
}

export const SceneSvg = memo(SceneSvgImpl);
