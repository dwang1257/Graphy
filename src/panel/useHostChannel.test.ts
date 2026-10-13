import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../settings/storage.js", () => ({
  loadPanelState: () => Promise.resolve({ shrunk: false }),
}));

vi.mock("./parentOrigin.js", () => ({
  detectParentOrigin: () => null,
  isAllowedParentOrigin: () => false,
}));

const { applyHintedTheme, hintedMode, initialTheme } = await import("./useHostChannel.js");

let dom: Window;

function boot(hash: string): boolean {
  dom.happyDOM.setURL(`chrome-extension://graphy/src/panel/index.html${hash}`);
  applyHintedTheme();
  return document.documentElement.classList.contains("dark");
}

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("applyHintedTheme", () => {
  it("follows the page theme when no mode is hinted", () => {
    expect(boot("#theme=dark")).toBe(true);
    expect(boot("#theme=light")).toBe(false);
  });

  it("lets an explicit hinted mode override the page theme", () => {
    expect(boot("#theme=dark&mode=light")).toBe(false);
    expect(boot("#theme=light&mode=dark")).toBe(true);
    expect(boot("#theme=dark&mode=auto")).toBe(true);
  });

  it("treats an unknown mode as auto", () => {
    expect(boot("#theme=dark&mode=sepia")).toBe(true);
    expect(hintedMode()).toBe("auto");
  });

  it("falls back to the color scheme media query without a page theme", () => {
    Object.assign(dom, { matchMedia: () => ({ matches: true }) });
    expect(boot("")).toBe(true);
    expect(initialTheme()).toBe("dark");
  });
});
