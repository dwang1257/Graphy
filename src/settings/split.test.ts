import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS } from "./schema.js";
import { encodeImageAssets, sameSettings, sanitizeImageAssets } from "./split.js";

describe("sameSettings", () => {
  it("compares style by value and images by identity of their data", () => {
    const image = "data:image/png;base64,abc";
    const a = { ...DEFAULT_SETTINGS, light: { ...DEFAULT_SETTINGS.light, backgroundImage: image } };
    const b = { ...DEFAULT_SETTINGS, light: { ...DEFAULT_SETTINGS.light, backgroundImage: `${image}` } };
    expect(sameSettings(a, b)).toBe(true);
    expect(sameSettings(a, { ...b, mode: "light" })).toBe(false);
    expect(sameSettings(a, { ...b, light: { ...b.light, backgroundImage: null } })).toBe(false);
    expect(sameSettings(a, { ...b, layout: { ...b.layout, nodeShape: "square" } })).toBe(false);
  });
});

describe("image assets", () => {
  const A = "data:image/png;base64,A";
  const B = "data:image/png;base64,B";

  it("round-trips recents and theme selections through the stored form", () => {
    const images = {
      library: { backgroundImage: [A, B], nodeBackgroundImage: [B] },
      light: { backgroundImage: B, nodeBackgroundImage: null },
      dark: { backgroundImage: A, nodeBackgroundImage: B },
    };
    const stored = encodeImageAssets(images);

    expect(stored.light).toEqual({ backgroundImage: 1, nodeBackgroundImage: null });
    expect(stored.dark).toEqual({ backgroundImage: 0, nodeBackgroundImage: 0 });
    expect(sanitizeImageAssets(structuredClone(stored))).toEqual(images);
  });

  it("reads legacy inline images and drops malformed recents and references", () => {
    const images = sanitizeImageAssets({
      library: { backgroundImage: [A, "", 4, A], nodeBackgroundImage: "nope" },
      light: { backgroundImage: B, nodeBackgroundImage: 7 },
      dark: { backgroundImage: 0, nodeBackgroundImage: {} },
    });

    expect(images).toEqual({
      library: { backgroundImage: [A], nodeBackgroundImage: [] },
      light: { backgroundImage: B, nodeBackgroundImage: null },
      dark: { backgroundImage: A, nodeBackgroundImage: null },
    });
  });

  it("treats a recents change as an image change", () => {
    const a = { ...DEFAULT_SETTINGS, library: { ...DEFAULT_SETTINGS.library, backgroundImage: [A] } };
    expect(sameSettings(a, { ...a, library: { ...a.library, backgroundImage: [A] } })).toBe(true);
    expect(sameSettings(a, { ...a, library: { ...a.library, backgroundImage: [A, B] } })).toBe(false);
  });
});
