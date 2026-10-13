import { normalizeCssHex } from "./cssColor.js";

export const NODE_SHAPES = ["circle", "square", "diamond"] as const;
export const EDGE_STYLES = ["solid", "dashed", "dotted"] as const;
export const THEMES = ["light", "dark"] as const;
export const THEME_MODES = ["auto", ...THEMES] as const;
export const IMAGE_SLOTS = ["backgroundImage", "nodeBackgroundImage"] as const;

export type NodeShape = (typeof NODE_SHAPES)[number];
export type EdgeStyle = (typeof EDGE_STYLES)[number];
export type Theme = (typeof THEMES)[number];
export type ThemeMode = (typeof THEME_MODES)[number];
export type ImageSlot = (typeof IMAGE_SLOTS)[number];
export type ImageLibrary = Record<ImageSlot, readonly string[]>;

export interface Palette {
  background: string;
  backgroundImage: string | null;
  nodeBackgroundImage: string | null;
  nodeFill: string;
  edgeColor: string;
}

export interface Layout {
  nodeShape: NodeShape;
  edgeStyle: EdgeStyle;
  showNullChildren: boolean;
  showListTerminal: boolean;
  showMatrixIndices: boolean;
  showArrowheads: boolean;
}

export interface Settings {
  mode: ThemeMode;
  light: Palette;
  dark: Palette;
  layout: Layout;
  library: ImageLibrary;
}

export const LIGHT: Palette = {
  background: "#fdf7f1",
  backgroundImage: null,
  nodeBackgroundImage: null,
  nodeFill: "#f1e5ff",
  edgeColor: "#7b736c",
};

export const DARK: Palette = {
  background: "#1a1815",
  backgroundImage: null,
  nodeBackgroundImage: null,
  nodeFill: "#3f2956",
  edgeColor: "#8f8c87",
};

interface ThemeColors {
  nodeStroke: string;
  rootFill: string;
  rootStroke: string;
  terminalText: string;
  edgeText: string;
  cycleColor: string;
  cellFill: string;
  cellEmptyFill: string;
  cellStroke: string;
  cellText: string;
  gutterText: string;
}

export const THEME_COLORS: Record<Theme, ThemeColors> = {
  light: {
    nodeStroke: "#7031a6",
    rootFill: "#d8bcfa",
    rootStroke: "#571f84",
    terminalText: "#7b736c",
    edgeText: "#544b45",
    cycleColor: "#c92420",
    cellFill: "#ddc4fc",
    cellEmptyFill: "#f5ede5",
    cellStroke: "#ccc2b8",
    cellText: "#1e130e",
    gutterText: "#7b736c",
  },
  dark: {
    nodeStroke: "#b88fe6",
    rootFill: "#694191",
    rootStroke: "#d8bcfa",
    terminalText: "#83807b",
    edgeText: "#c7c4be",
    cycleColor: "#f47c6e",
    cellFill: "#543772",
    cellEmptyFill: "#262421",
    cellStroke: "#45423e",
    cellText: "#eeebe5",
    gutterText: "#898681",
  },
};

const ROOT_TINT = 0.25;

function mixHex(base: string, toward: string, amount: number): string {
  const channel = (hex: string, i: number): number => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const mixed = [0, 1, 2].map((i) => Math.round(channel(base, i) + (channel(toward, i) - channel(base, i)) * amount));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function rootFillFor(theme: Theme, nodeFill: string): string {
  const { rootFill, rootStroke } = THEME_COLORS[theme];
  return nodeFill === DEFAULT_SETTINGS[theme].nodeFill ? rootFill : mixHex(nodeFill, rootStroke, ROOT_TINT);
}

function paletteFrom(stored: unknown, defaults: Palette): Palette {
  const source = asRecord(stored);
  return {
    background: normalizeCssHex(source.background) ?? defaults.background,
    backgroundImage: imageUrl(source.backgroundImage, defaults.backgroundImage),
    nodeBackgroundImage: imageUrl(source.nodeBackgroundImage, defaults.nodeBackgroundImage),
    nodeFill: normalizeCssHex(source.nodeFill) ?? defaults.nodeFill,
    edgeColor: normalizeCssHex(source.edgeColor) ?? defaults.edgeColor,
  };
}

export const DEFAULT_LAYOUT: Layout = {
  nodeShape: "circle",
  edgeStyle: "solid",
  showNullChildren: false,
  showListTerminal: true,
  showMatrixIndices: true,
  showArrowheads: true,
};

export const EMPTY_LIBRARY: ImageLibrary = { backgroundImage: [], nodeBackgroundImage: [] };

export const DEFAULT_SETTINGS: Settings = {
  mode: "auto",
  light: LIGHT,
  dark: DARK,
  layout: DEFAULT_LAYOUT,
  library: EMPTY_LIBRARY,
};

export function resolveTheme(mode: ThemeMode, page: Theme): Theme {
  return mode === "auto" ? page : mode;
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.find((option) => option === value) ?? fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function imageUrl(v: unknown, fallback: string | null): string | null {
  if (v === null) return null;
  if (typeof v === "string" && v.length > 0) return v;
  return fallback;
}

function layoutFrom(stored: unknown): Layout {
  const source = asRecord(stored);
  return {
    nodeShape: enumValue(source.nodeShape, NODE_SHAPES, DEFAULT_LAYOUT.nodeShape),
    edgeStyle: enumValue(source.edgeStyle, EDGE_STYLES, DEFAULT_LAYOUT.edgeStyle),
    showNullChildren: bool(source.showNullChildren, DEFAULT_LAYOUT.showNullChildren),
    showListTerminal: bool(source.showListTerminal, DEFAULT_LAYOUT.showListTerminal),
    showMatrixIndices: bool(source.showMatrixIndices, DEFAULT_LAYOUT.showMatrixIndices),
    showArrowheads: bool(source.showArrowheads, DEFAULT_LAYOUT.showArrowheads),
  };
}

export function withDefaults(stored: unknown): Settings {
  const s = asRecord(stored);
  const light = paletteFrom(s.light, LIGHT);
  const dark = paletteFrom(s.dark, DARK);
  return {
    mode: enumValue(s.mode, THEME_MODES, DEFAULT_SETTINGS.mode),
    light,
    dark,
    layout: layoutFrom(s.layout),
    library: libraryOf(light, dark),
  };
}

function libraryOf(light: Palette, dark: Palette): ImageLibrary {
  const used = (slot: ImageSlot): string[] =>
    [...new Set([light[slot], dark[slot]])].filter((url): url is string => url !== null);
  return { backgroundImage: used("backgroundImage"), nodeBackgroundImage: used("nodeBackgroundImage") };
}
