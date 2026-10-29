import { describe, expect, it } from "vitest";

import { PLACEHOLDER } from "../core/dot/paintRoles.js";
import { DEFAULT_SETTINGS, THEME_COLORS } from "../settings/schema.js";
import { DARK_INK } from "./imageInk.js";
import { paintColors, resolveColor, svgPaint } from "./svgPaint.js";

describe("svgPaint", () => {
  it("resolves only placeholder colors to palette roles", () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    expect(resolveColor(PLACEHOLDER.nodeFill, paint)).toEqual({ value: DEFAULT_SETTINGS.light.nodeFill, role: "nodeFill" });
    expect(resolveColor(PLACEHOLDER.nodeStroke, paint)).toEqual({ value: THEME_COLORS.light.nodeStroke, role: "nodeStroke" });
    expect(resolveColor("none", paint)).toEqual({ value: "none", role: undefined });
    expect(resolveColor("black", paint)).toEqual({ value: "black", role: undefined });
  });

  it("lets a frame swap one paint role for another", () => {
    const paint = svgPaint("light", DEFAULT_SETTINGS.light, null, undefined);
    const swap = (role: string) => (role === "edge" ? "cycle" as const : role as "edge");
    expect(resolveColor(PLACEHOLDER.edge, paint, swap)).toEqual({ value: THEME_COLORS.light.cycleColor, role: "cycle" });
  });

  it("inks labels with contrast against a custom node fill", () => {
    const paint = svgPaint("light", { ...DEFAULT_SETTINGS.light, nodeFill: "#ffffff" }, null, undefined);
    expect(resolveColor(PLACEHOLDER.nodeInk, paint).value).toBe(DARK_INK);
    expect(resolveColor(PLACEHOLDER.rootFill, paint).value).toBe("#d5c7e0");
  });

  it("inks stage text for the stage's own tone, not the chrome theme", () => {
    const night = paintColors("light", DEFAULT_SETTINGS.light, "dark");
    expect([night.edgeText, night.gutterText, night.terminal]).toEqual([THEME_COLORS.dark.edgeText, THEME_COLORS.dark.gutterText, THEME_COLORS.dark.terminalText]);
    expect(night.cellText).toBe(THEME_COLORS.light.cellText);
    const plain = paintColors("light", DEFAULT_SETTINGS.light);
    expect([plain.edgeText, plain.gutterText, plain.terminal]).toEqual([THEME_COLORS.light.edgeText, THEME_COLORS.light.gutterText, THEME_COLORS.light.terminalText]);
  });

  it("derives the root fill from the node fill, keeping the tuned default root", () => {
    expect(paintColors("light", DEFAULT_SETTINGS.light).rootFill).toBe(THEME_COLORS.light.rootFill);
    expect(paintColors("dark", DEFAULT_SETTINGS.dark).rootFill).toBe(THEME_COLORS.dark.rootFill);
    expect(paintColors("light", { ...DEFAULT_SETTINGS.light, nodeFill: "#ff00ff" }).rootFill).toBe("#d508e0");
    expect(paintColors("dark", { ...DEFAULT_SETTINGS.dark, nodeFill: "#ff00ff" }).rootFill).toBe("#f52ffe");
  });

  it("inks node labels with the warm palette text colors", () => {
    expect(paintColors("light", DEFAULT_SETTINGS.light).nodeInk).toBe("#1e130e");
    expect(paintColors("dark", DEFAULT_SETTINGS.dark).nodeInk).toBe("#f5f1ec");
  });

  it("refuses paint values that could reference other resources", () => {
    const colors = paintColors("light", { ...DEFAULT_SETTINGS.light, nodeFill: "url(https://example.com/x.svg#a)", edgeColor: "rgb(1, 2, 3)" });
    expect(colors.nodeFill).toBe("#000000");
    expect(colors.edge).toBe("rgb(1, 2, 3)");
  });
});
