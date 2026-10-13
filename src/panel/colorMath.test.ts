import { describe, expect, it } from "vitest";

import { clamp01, hexToHsv, hsvToHex } from "./colorMath.js";

describe("color math", () => {
  it("converts primaries and grays between hex and hsv", () => {
    expect(hexToHsv("#ff0000")).toEqual({ h: 0, s: 1, v: 1 });
    expect(hexToHsv("#00ff00")).toEqual({ h: 120, s: 1, v: 1 });
    expect(hexToHsv("#0000ff")).toEqual({ h: 240, s: 1, v: 1 });
    expect(hexToHsv("#808080", 200)).toEqual({ h: 200, s: 0, v: 128 / 255 });
    expect(hexToHsv("#000000", 42)).toEqual({ h: 42, s: 0, v: 0 });
  });

  it("round-trips every preset-like color exactly", () => {
    for (const hex of ["#fdf7f1", "#7031a6", "#1a1815", "#b6522d", "#0e101f", "#ffffff", "#000000", "#00ff7f"]) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    }
  });

  it("wraps hue and clamps picker positions", () => {
    expect(hsvToHex({ h: 360, s: 1, v: 1 })).toBe("#ff0000");
    expect(hsvToHex({ h: -120, s: 1, v: 1 })).toBe("#0000ff");
    expect([clamp01(-0.2), clamp01(0.4), clamp01(1.3)]).toEqual([0, 0.4, 1]);
  });
});
