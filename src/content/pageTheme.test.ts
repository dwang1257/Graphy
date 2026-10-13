import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readPageTheme, watchPageTheme } from "./pageTheme.js";

let dom: Window;

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("MutationObserver", dom.MutationObserver);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await dom.happyDOM.close();
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("readPageTheme", () => {
  it("reads LeetCode's dark class on the root element", () => {
    const root = dom.document.documentElement as unknown as Element;
    expect(readPageTheme(root)).toBe("light");
    root.className = "dark";
    expect(readPageTheme(root)).toBe("dark");
    root.className = "light";
    expect(readPageTheme(root)).toBe("light");
  });
});

describe("watchPageTheme", () => {
  it("reports the current theme, then only real changes, until stopped", async () => {
    const root = dom.document.documentElement as unknown as Element;
    root.className = "light";
    const seen = vi.fn();
    const stop = watchPageTheme(seen, root);
    expect(seen.mock.calls).toEqual([["light"]]);

    root.className = "dark";
    await flush();
    root.setAttribute("style", "color-scheme: dark");
    root.className = "dark";
    await flush();
    expect(seen.mock.calls).toEqual([["light"], ["dark"]]);

    stop();
    root.className = "light";
    await flush();
    expect(seen.mock.calls).toEqual([["light"], ["dark"]]);
  });
});
