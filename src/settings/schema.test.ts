import { describe, expect, it } from "vitest";

import { DARK, DEFAULT_LAYOUT, DEFAULT_SETTINGS, LIGHT, resolveTheme, withDefaults } from "./schema.js";

describe("theme mode", () => {
  it("follows the page by default and keeps a saved explicit mode", () => {
    expect(withDefaults({}).mode).toBe("auto");
    expect(withDefaults({ mode: "dark" }).mode).toBe("dark");
    expect(withDefaults({ mode: "light" }).mode).toBe("light");
    expect(withDefaults({ mode: "auto" }).mode).toBe("auto");
  });

  it("resolves auto to the page theme and explicit modes to themselves", () => {
    expect(resolveTheme("auto", "dark")).toBe("dark");
    expect(resolveTheme("auto", "light")).toBe("light");
    expect(resolveTheme("light", "dark")).toBe("light");
    expect(resolveTheme("dark", "light")).toBe("dark");
  });
});

describe("withDefaults", () => {
  it("falls back to defaults for retired node shapes and edge styles", () => {
    for (const [nodeShape, edgeStyle] of [["hexagon", "bold"], ["ellipse", "dotted"], ["box", "dashed"]] as const) {
      const { layout } = withDefaults({ layout: { nodeShape, edgeStyle } });
      expect(layout.nodeShape).toBe(DEFAULT_LAYOUT.nodeShape);
      expect(layout.edgeStyle).toBe(edgeStyle === "bold" ? DEFAULT_LAYOUT.edgeStyle : edgeStyle);
    }
  });

  it("uses defaults for invalid layout enums and booleans", () => {
    const settings = withDefaults({
      mode: "sepia",
      layout: {
        nodeShape: "not-a-shape",
        edgeStyle: 7,
        showNullChildren: "true",
        showListTerminal: 0,
        showMatrixIndices: "false",
        showArrowheads: undefined,
      },
    });

    expect(settings.mode).toBe(DEFAULT_SETTINGS.mode);
    expect(settings.layout.nodeShape).toBe(DEFAULT_LAYOUT.nodeShape);
    expect(settings.layout.edgeStyle).toBe(DEFAULT_LAYOUT.edgeStyle);
    expect(settings.layout.showNullChildren).toBe(DEFAULT_LAYOUT.showNullChildren);
    expect(settings.layout.showListTerminal).toBe(DEFAULT_LAYOUT.showListTerminal);
    expect(settings.layout.showMatrixIndices).toBe(DEFAULT_LAYOUT.showMatrixIndices);
    expect(settings.layout.showArrowheads).toBe(DEFAULT_LAYOUT.showArrowheads);
  });

  it("does not spread malformed primitive settings bags", () => {
    const settings = withDefaults("malformed");

    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it("drops stored keys the panel no longer lets users edit", () => {
    const settings = withDefaults({
      layout: { nodeShape: "square", splines: "ortho", rankdir: "LR", fontFamily: "Outfit", fontSize: 13, nodeSize: 1.5 },
      light: { nodeFill: "#123456", nodeStroke: "#4f46e5", rootFill: "#000000", cellFill: "#c7d2fe" },
      dark: { edgeText: "#cbd5e1", cycleColor: "#fb7185" },
    });

    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      layout: { ...DEFAULT_LAYOUT, nodeShape: "square" },
      light: { ...LIGHT, nodeFill: "#123456" },
    });
  });

  it("keeps colors the user picked and normalizes their hex form", () => {
    const settings = withDefaults({
      light: { background: "#ABC", nodeFill: "#123456", backgroundImage: "data:image/png;base64,AA" },
      dark: { edgeColor: "#FEDCBA", nodeFill: "not a color" },
    });

    expect(settings.light.background).toBe("#aabbcc");
    expect(settings.light.nodeFill).toBe("#123456");
    expect(settings.light.backgroundImage).toBe("data:image/png;base64,AA");
    expect(settings.dark.edgeColor).toBe("#fedcba");
    expect(settings.dark.nodeFill).toBe(DARK.nodeFill);
  });
});
