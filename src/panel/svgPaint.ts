import { roleOfPlaceholder, type PaintColors, type PaintRole } from "../core/dot/paintRoles.js";
import { THEME_COLORS, rootFillFor, type Palette, type Theme } from "../settings/schema.js";
import { contrastInkFromCss } from "./imageInk.js";

export interface NodeImagePaint {
  url: string;
  ink: string | undefined;
}

export interface SvgPaint {
  colors: PaintColors;
  nodeImage: NodeImagePaint | null;
}

const SAFE_COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl|oklch|oklab|lab|lch|hwb)a?\([0-9a-z\s.,%/+-]*\))$/i;
const FALLBACK_COLOR = "#000000";

function safeColor(value: string): string {
  const color = value.trim();
  return SAFE_COLOR.test(color) ? color : FALLBACK_COLOR;
}

export type PaintPalette = Pick<Palette, "nodeFill" | "edgeColor">;

export function paintColors(theme: Theme, palette: PaintPalette, stageTone: Theme = theme): PaintColors {
  const colors = THEME_COLORS[theme];
  const stage = THEME_COLORS[stageTone];
  const rootFill = safeColor(rootFillFor(theme, palette.nodeFill));
  return {
    nodeFill: safeColor(palette.nodeFill),
    nodeStroke: colors.nodeStroke,
    nodeInk: contrastInkFromCss(palette.nodeFill),
    rootFill,
    rootStroke: colors.rootStroke,
    rootInk: contrastInkFromCss(rootFill),
    terminal: stage.terminalText,
    edge: safeColor(palette.edgeColor),
    edgeText: stage.edgeText,
    cycle: colors.cycleColor,
    cellFill: colors.cellFill,
    cellEmptyFill: colors.cellEmptyFill,
    cellStroke: colors.cellStroke,
    cellText: colors.cellText,
    gutterText: stage.gutterText,
  };
}

export function svgPaint(theme: Theme, palette: PaintPalette, nodeImageUrl: string | null, nodeInk: string | undefined, stageTone: Theme = theme): SvgPaint {
  return {
    colors: paintColors(theme, palette, stageTone),
    nodeImage: nodeImageUrl ? { url: nodeImageUrl, ink: nodeInk } : null,
  };
}

export interface ResolvedColor {
  value: string;
  role: PaintRole | undefined;
}

export function resolveColor(color: string, paint: SvgPaint, swap?: (role: PaintRole) => PaintRole): ResolvedColor {
  const placeholder = roleOfPlaceholder(color);
  const role = placeholder && swap ? swap(placeholder) : placeholder;
  return { value: role ? paint.colors[role] : color, role };
}
