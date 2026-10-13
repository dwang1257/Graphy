import { describe, expect, it } from "vitest";

import { LIBRARY_LIMIT, clearImage, forgetImage, pickImage, withLibrary } from "./library.js";
import { DEFAULT_SETTINGS, EMPTY_LIBRARY, type Settings } from "./schema.js";

const A = "data:image/png;base64,A";
const B = "data:image/png;base64,B";
const C = "data:image/png;base64,C";
const D = "data:image/png;base64,D";

function settings(overrides: { light?: string | null; dark?: string | null; library?: string[] } = {}): Settings {
  return {
    ...DEFAULT_SETTINGS,
    light: { ...DEFAULT_SETTINGS.light, backgroundImage: overrides.light ?? null },
    dark: { ...DEFAULT_SETTINGS.dark, backgroundImage: overrides.dark ?? null },
    library: { ...EMPTY_LIBRARY, backgroundImage: overrides.library ?? [] },
  };
}

describe("pickImage", () => {
  it("puts a new upload first and applies it to one theme only", () => {
    const next = pickImage(settings({ library: [A] }), "dark", "backgroundImage", B);

    expect(next.library.backgroundImage).toEqual([B, A]);
    expect(next.dark.backgroundImage).toBe(B);
    expect(next.light.backgroundImage).toBeNull();
    expect(next.library.nodeBackgroundImage).toEqual([]);
  });

  it("selects a recent image without reordering the recents", () => {
    const next = pickImage(settings({ library: [A, B, C] }), "light", "backgroundImage", C);

    expect(next.library.backgroundImage).toEqual([A, B, C]);
    expect(next.light.backgroundImage).toBe(C);
  });

  it("returns the same settings when the image is already selected", () => {
    const start = settings({ light: A, library: [A] });
    expect(pickImage(start, "light", "backgroundImage", A)).toBe(start);
  });

  it(`keeps at most ${LIBRARY_LIMIT} recents by dropping the oldest image no theme uses`, () => {
    const next = pickImage(settings({ light: C, dark: B, library: [A, B, C] }), "dark", "backgroundImage", D);

    expect(next.library.backgroundImage).toEqual([D, A, C]);
    expect(next.dark.backgroundImage).toBe(D);
    expect(next.light.backgroundImage).toBe(C);
  });
});

describe("withLibrary", () => {
  it("adds images a theme uses but the recents lost, then trims unused ones", () => {
    const next = withLibrary(settings({ light: D, dark: A, library: [A, B, C] }));

    expect(next.library.backgroundImage).toEqual([A, B, D]);
  });

  it("returns the same settings when the recents already hold every image in use", () => {
    const start = settings({ light: A, library: [A, B] });
    expect(withLibrary(start)).toBe(start);
  });
});

describe("clearImage", () => {
  it("switches one theme back to its color and keeps the image in recents", () => {
    const start = settings({ light: A, dark: A, library: [A] });
    const next = clearImage(start, "light", "backgroundImage");

    expect(next.light.backgroundImage).toBeNull();
    expect(next.dark.backgroundImage).toBe(A);
    expect(next.library).toBe(start.library);
    expect(clearImage(next, "light", "backgroundImage")).toBe(next);
  });
});

describe("forgetImage", () => {
  it("removes an image from recents and from every theme that used it", () => {
    const next = forgetImage(settings({ light: A, dark: A, library: [A, B] }), "backgroundImage", A);

    expect(next.library.backgroundImage).toEqual([B]);
    expect(next.light.backgroundImage).toBeNull();
    expect(next.dark.backgroundImage).toBeNull();
  });

  it("returns the same settings for an unknown image", () => {
    const start = settings({ library: [A] });
    expect(forgetImage(start, "backgroundImage", B)).toBe(start);
  });
});
