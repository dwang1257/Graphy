import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";

import {
  MIN_PANEL_HEIGHT,
  MIN_PANEL_WIDTH,
  RESIZE_CORNERS,
  RESIZE_HIT_INSET_PX,
  RESIZE_HIT_PX,
  TITLEBAR_PX,
  applyShellStyles,
  clampPanelBox,
  createStyleWriter,
  anchoredBox,
  anchorOf,
  resizeHitPosition,
  roundBox,
  shellClipPath,
} from "./shellLayout.js";

describe("clampPanelBox", () => {
  it("pulls a persisted off-screen origin back so the full panel stays visible", () => {
    const next = clampPanelBox(
      { x: 1840, y: 1040, width: 460, height: 520 },
      { width: 1920, height: 1080 },
    );

    expect(next).toEqual({ x: 1460, y: 560, width: 460, height: 520 });
    expect(next.x + next.width).toBeLessThanOrEqual(1920);
    expect(next.y + next.height).toBeLessThanOrEqual(1080);
  });

  it("keeps the title bar and close controls on screen on a short viewport", () => {
    const next = clampPanelBox(
      { x: 800, y: 700, width: 460, height: 520 },
      { width: 400, height: 300 },
    );

    expect(next.width).toBe(Math.max(MIN_PANEL_WIDTH, 400));
    expect(next.height).toBe(Math.max(MIN_PANEL_HEIGHT, 300));
    expect(next.x).toBe(0);
    expect(next.y).toBe(0);
    expect(next.y + TITLEBAR_PX).toBeLessThanOrEqual(300);
  });

  it("positions a shrunk panel by its title bar so it can sit at the bottom edge", () => {
    const viewport = { width: 1920, height: 1080 };
    const box = { x: 100, y: 1040, width: 460, height: 520 };

    expect(clampPanelBox(box, viewport, true)).toEqual(box);
    expect(clampPanelBox({ ...box, y: 2000 }, viewport, true).y).toBe(1080 - TITLEBAR_PX);
    expect(clampPanelBox(box, viewport).y).toBe(1080 - 520);
  });
});

describe("anchoredBox", () => {
  it("places the default panel at the bottom left, away from the editor and testcase panes", () => {
    for (const viewport of [{ width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
      const box = clampPanelBox(anchoredBox({ left: 16, bottom: 56, width: 460, height: 520 }, viewport), viewport);
      expect(box).toEqual({ x: 16, y: viewport.height - 520 - 56, width: 460, height: 520 });
      expect(box.x + box.width).toBeLessThan(viewport.width / 2);
    }
  });

  it("round-trips a box through its bottom-left anchor", () => {
    const viewport = { width: 1200, height: 800 };
    const box = { x: 40, y: 200, width: 460, height: 520 };
    const anchor = anchorOf(box, viewport);
    expect(anchor).toEqual({ left: 40, bottom: 80 });
    expect(anchoredBox({ ...anchor, width: 460, height: 520 }, viewport)).toEqual(box);
  });
});

describe("roundBox", () => {
  it("snaps fractional geometry to whole pixels", () => {
    expect(roundBox({ x: 10.4, y: 135.609, width: 460.5, height: 519.49 })).toEqual({ x: 10, y: 136, width: 461, height: 519 });
  });
});

describe("resizeHitPosition", () => {
  it("overlaps the panel only in the corner gutter outside the titlebar and statusbar controls", () => {
    const box = { x: 100, y: 120, width: 460, height: 520 };
    for (const corner of RESIZE_CORNERS) {
      const { left, top } = resizeHitPosition(box, corner, { width: 1200, height: 800 });
      const overlapX = Math.min(left + RESIZE_HIT_PX, box.x + box.width) - Math.max(left, box.x);
      const overlapY = Math.min(top + RESIZE_HIT_PX, box.y + box.height) - Math.max(top, box.y);
      expect([corner, overlapX, overlapY]).toEqual([corner, RESIZE_HIT_INSET_PX, RESIZE_HIT_INSET_PX]);
    }
  });

  it("keeps every hit fully inside the viewport when the panel fills it", () => {
    const viewport = { width: 1200, height: 800 };
    for (const corner of RESIZE_CORNERS) {
      const { left, top } = resizeHitPosition({ x: 0, y: 0, ...viewport }, corner, viewport);
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + RESIZE_HIT_PX).toBeLessThanOrEqual(viewport.width);
      expect(top + RESIZE_HIT_PX).toBeLessThanOrEqual(viewport.height);
    }
  });
});

describe("createStyleWriter", () => {
  it("writes each property only when its value changes", () => {
    const el = new Window().document.createElement("div") as unknown as HTMLElement;
    const setProperty = vi.spyOn(el.style, "setProperty");
    const write = createStyleWriter();

    write(el, { left: "10px", top: "20px" });
    write(el, { left: "10px", top: "20px" });
    write(el, { left: "12px", top: "20px" });

    expect(setProperty.mock.calls.map(([prop, value]) => [prop, value])).toEqual([
      ["left", "10px"],
      ["top", "20px"],
      ["left", "12px"],
    ]);
    expect(el.style.left).toBe("12px");
  });
});

describe("shellClipPath", () => {
  it("clips square corners and hides everything below the title bar only while shrinking", () => {
    expect(shellClipPath(520, false)).toBe("inset(0px 0px 0px 0px)");
    expect(shellClipPath(520, true)).toBe(`inset(0px 0px ${520 - TITLEBAR_PX}px 0px)`);
    expect(shellClipPath(520, true, true)).toBe("inset(0px 0px 0px 0px)");
    expect(shellClipPath(TITLEBAR_PX - 10, true)).toBe("inset(0px 0px 0px 0px)");
  });
});

describe("applyShellStyles", () => {
  it("collapses a settled shrunk shell to the title bar while the iframe keeps its size", () => {
    const document = new Window().document;
    const shell = document.createElement("div") as unknown as HTMLElement;
    const frame = document.createElement("iframe") as unknown as HTMLElement;

    applyShellStyles(shell, frame, { x: 4, y: 8, width: 460, height: 520, open: true, shrunk: true }, { settle: true });

    expect(shell.dataset.open).toBe("true");
    expect(shell.style.height).toBe(`${TITLEBAR_PX}px`);
    expect(shell.style.left).toBe("4px");
    expect(frame.style.height).toBe("520px");
  });

  it("leaves the clip path alone when asked to", () => {
    const document = new Window().document;
    const shell = document.createElement("div") as unknown as HTMLElement;
    const frame = document.createElement("iframe") as unknown as HTMLElement;
    shell.style.setProperty("clip-path", "inset(1px)");

    applyShellStyles(shell, frame, { x: 0, y: 0, width: 460, height: 520, open: true, shrunk: false }, { clipPath: false });

    expect(shell.style.getPropertyValue("clip-path")).toBe("inset(1px)");
  });
});
