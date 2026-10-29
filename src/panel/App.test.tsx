import { Window } from "happy-dom";
import { Graphviz } from "@hpcc-js/wasm-graphviz";
import { options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TRACE_SENTINEL } from "../core/traceWire.js";
import { DEFAULT_SETTINGS, type Settings } from "../settings/schema.js";

type Update = (prev: Settings) => Settings;

const harness = vi.hoisted(() => ({
  resolveLoad: undefined as ((settings: unknown) => void) | undefined,
  remote: undefined as ((update: Update) => void) | undefined,
  saves: [] as unknown[],
  drawer: [] as Array<Record<string, unknown>>,
  titleBar: [] as Array<Record<string, unknown>>,
  allowParent: false,
  graphviz: null as Graphviz | null,
}));

vi.mock("./graphviz.js", () => ({
  layout: (dot: string, format: "svg" | "json" = "svg") => Promise.resolve(
    harness.graphviz ? harness.graphviz.layout(dot, format, "dot") : JSON.stringify({ bb: `0,0,${dot.length},10`, objects: [] }),
  ),
}));

vi.mock("./parentOrigin.js", () => ({
  detectParentOrigin: () => null,
  isAllowedParentOrigin: () => harness.allowParent,
}));

vi.mock("./imageUpload.js", () => ({
  compactSettingsImages: (settings: unknown) => Promise.resolve(settings),
}));

vi.mock("../settings/storage.js", () => ({
  loadSettings: () => new Promise((resolve) => {
    harness.resolveLoad = resolve;
  }),
  loadOverrides: () => Promise.resolve({}),
  loadPanelState: () => Promise.resolve({ shrunk: false }),
  onSettingsChanged: (handler: (update: Update) => void) => {
    harness.remote = handler;
    return () => undefined;
  },
  saveOverrides: () => Promise.resolve(),
  saveSettings: (settings: unknown) => {
    harness.saves.push(settings);
    return Promise.resolve();
  },
  withOverrideKind: (all: unknown) => all,
}));

vi.mock("./SettingsDrawer.js", () => ({
  SettingsDrawer: (props: Record<string, unknown>) => {
    harness.drawer.push(props);
    return null;
  },
}));

vi.mock("./TitleBar.js", () => ({
  TitleBar: (props: Record<string, unknown>) => {
    harness.titleBar.push(props);
    return null;
  },
}));

const { App } = await import("./App.js");
const { applyHintedTheme } = await import("./useHostChannel.js");
const { SETTINGS_SAVE_DELAY_MS } = await import("./useSettingsStore.js");

let dom: Window;
let container: HTMLDivElement;

const LIGHT: Settings = { ...DEFAULT_SETTINGS, mode: "light" };

async function mount(): Promise<void> {
  await act(async () => {
    render(<App />, container);
  });
}

async function load(settings: Settings): Promise<void> {
  await act(async () => {
    harness.resolveLoad?.(settings);
    await Promise.resolve();
  });
}

function lastDrawer(): { settings: Settings; onChange: (update: Settings | Update) => void; onClose: () => void } {
  return harness.drawer.at(-1) as never;
}

async function pageTheme(theme: "light" | "dark"): Promise<void> {
  await act(async () => {
    const data = { channel: "graphy:panel", type: "theme", theme };
    window.dispatchEvent(new dom.MessageEvent("message", { data, source: dom as never }) as unknown as Event);
  });
}

function isDark(): boolean | undefined {
  const panel = container.querySelector(".panel")?.classList.contains("dark");
  expect(document.documentElement.classList.contains("dark")).toBe(panel);
  return panel;
}

async function openDrawer(): Promise<void> {
  await act(async () => {
    (harness.titleBar.at(-1)!.onToggleSettings as () => void)();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  dom = new Window();
  Object.assign(dom, { setTimeout, clearTimeout });
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("parent", dom);
  vi.stubGlobal("DOMParser", dom.DOMParser);
  vi.stubGlobal("getComputedStyle", dom.getComputedStyle.bind(dom));
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    disconnect(): void {}
  });
  container = document.createElement("div") as unknown as HTMLDivElement;
  document.body.append(container as unknown as Node);
  harness.resolveLoad = undefined;
  harness.remote = undefined;
  harness.saves.length = 0;
  harness.drawer.length = 0;
  harness.titleBar.length = 0;
  harness.allowParent = false;
  harness.graphviz = null;
});

afterEach(() => {
  render(null, container);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("App settings", () => {
  it("holds the first paint until stored settings load", async () => {
    await mount();
    expect(container.innerHTML).toBe("");
    await load(LIGHT);
    const panel = container.querySelector(".panel");
    expect(panel).not.toBeNull();
    expect(panel?.classList.contains("dark")).toBe(false);
  });

  it("keeps one polite status region mounted for canvas messages", async () => {
    await mount();
    await load(LIGHT);
    const status = container.querySelectorAll("[role=status]");
    expect(status).toHaveLength(1);
    expect(status[0]?.getAttribute("aria-live")).toBe("polite");
    expect(status[0]?.textContent).toBe(container.querySelector(".placeholder")?.textContent);
  });

  it("applies updater changes synchronously through a stable callback and saves once after the burst", async () => {
    await mount();
    await load(LIGHT);
    await openDrawer();
    const onChange = lastDrawer().onChange;
    const onClose = lastDrawer().onClose;

    await act(async () => {
      onChange((prev) => ({ ...prev, light: { ...prev.light, nodeFill: "#111111" } }));
      onChange((prev) => ({ ...prev, light: { ...prev.light, edgeColor: "#222222" } }));
    });
    expect(lastDrawer().settings.light.nodeFill).toBe("#111111");
    expect(lastDrawer().settings.light.edgeColor).toBe("#222222");
    expect(lastDrawer().onChange).toBe(onChange);
    expect(lastDrawer().onClose).toBe(onClose);
    expect(harness.saves).toHaveLength(0);

    vi.advanceTimersByTime(SETTINGS_SAVE_DELAY_MS);
    expect(harness.saves).toHaveLength(1);
    expect((harness.saves[0] as Settings).light.edgeColor).toBe("#222222");
  });

  it("flushes a pending save when the page is hidden", async () => {
    await mount();
    await load(LIGHT);
    await openDrawer();
    await act(async () => {
      lastDrawer().onChange((prev) => ({ ...prev, mode: "dark" }));
    });
    window.dispatchEvent(new dom.Event("pagehide") as unknown as Event);
    expect(harness.saves).toHaveLength(1);
    vi.advanceTimersByTime(SETTINGS_SAVE_DELAY_MS);
    expect(harness.saves).toHaveLength(1);
  });

  it("keeps title bar callbacks stable across settings changes", async () => {
    await mount();
    await load(LIGHT);
    await openDrawer();
    const before = harness.titleBar.at(-1)!;
    await act(async () => {
      lastDrawer().onChange((prev) => ({ ...prev, mode: "dark" }));
    });
    const after = harness.titleBar.at(-1)!;
    for (const key of ["onFit", "onToggleSettings", "onClose", "onToggleShrunk", "onDrag", "onDragEnd", "onKindChange"]) {
      expect(after[key]).toBe(before[key]);
    }
    expect(container.querySelector(".panel")?.classList.contains("dark")).toBe(true);
  });

  it("ignores remote changes that match the current settings and applies real ones", async () => {
    await mount();
    await load(LIGHT);
    await openDrawer();
    const renders = harness.drawer.length;
    await act(async () => {
      harness.remote?.((prev) => ({ ...prev, light: { ...prev.light } }));
    });
    expect(harness.drawer.length).toBe(renders);
    await act(async () => {
      harness.remote?.((prev) => ({ ...prev, light: { ...prev.light, nodeFill: "#abcdef" } }));
    });
    expect(lastDrawer().settings.light.nodeFill).toBe("#abcdef");
    expect(harness.saves).toHaveLength(0);
  });

  it("starts in the page theme the host put in its URL", async () => {
    dom.happyDOM.setURL("chrome-extension://graphy/src/panel/index.html#theme=dark");
    await mount();
    await load(DEFAULT_SETTINGS);
    expect(isDark()).toBe(true);
  });

  it("keeps the hinted root theme until stored settings load", async () => {
    dom.happyDOM.setURL("chrome-extension://graphy/src/panel/index.html#theme=light&mode=dark");
    applyHintedTheme();
    await mount();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    await load(LIGHT);
    expect(isDark()).toBe(false);
  });

  it("follows the page theme in auto mode and ignores it for an explicit mode", async () => {
    harness.allowParent = true;
    await mount();
    await load(DEFAULT_SETTINGS);
    await openDrawer();
    await pageTheme("dark");
    expect(isDark()).toBe(true);
    expect(lastDrawer()).toMatchObject({ activePalette: "dark" });
    await pageTheme("light");
    expect(isDark()).toBe(false);
    expect(lastDrawer()).toMatchObject({ activePalette: "light" });

    await act(async () => {
      lastDrawer().onChange((prev) => ({ ...prev, mode: "dark" }));
    });
    expect(isDark()).toBe(true);
    expect(lastDrawer()).toMatchObject({ activePalette: "dark" });
  });
});

describe("App custom input errors", () => {
  function describedIds(): string[] {
    return [...container.querySelectorAll(".custom-input-field")].flatMap(
      (field) => field.getAttribute("aria-describedby")?.split(" ") ?? [],
    );
  }

  async function draw(value: string, index = 0): Promise<void> {
    const field = container.querySelectorAll<HTMLTextAreaElement>(".custom-input-field")[index]!;
    await act(async () => {
      field.value = value;
      field.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
    });
    await act(async () => {
      field.dispatchEvent(new dom.KeyboardEvent("keydown", { key: "Enter", bubbles: true }) as unknown as Event);
    });
  }

  it("marks fields invalid only while their errors are on the canvas", async () => {
    await mount();
    await load(LIGHT);
    await act(async () => {
      container.querySelector<HTMLButtonElement>("#graphy-case-tab-custom")!.click();
    });
    expect(describedIds()).toEqual([]);
    expect(container.querySelector(".custom-input-field")?.getAttribute("aria-invalid")).toBe("false");

    await draw("[1,2");
    const ids = describedIds();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => document.getElementById(id)?.closest(".placeholder"))).toBe(true);

    await draw("[1,2,3]");
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".custom-add")!.click();
    });
    for (const kind of container.querySelectorAll<HTMLSelectElement>(".custom-kind-select")) {
      await act(async () => {
        kind.value = "binary-tree";
        kind.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
      });
    }
    await draw("[[1],[2,3]]", 1);
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(container.querySelector(".placeholder")).toBeNull();
    expect(describedIds()).toEqual([]);
    expect([...container.querySelectorAll(".custom-input-field")].map((field) => field.getAttribute("aria-invalid"))).toEqual(["false", "false"]);
  });
});

describe("App trace playback", () => {
  it("keeps the trace step when a style toggle rebuilds the panes", async () => {
    harness.allowParent = true;
    await mount();
    await load(LIGHT);
    const payload = {
      cases: ["[[2,1],[1,1]]"],
      code: "",
      lang: "python3",
      slug: "rotting-oranges",
      source: "editor",
      at: 1,
      params: [{ name: "grid", type: "List[List[int]]" }],
      stdoutByCase: [`${TRACE_SENTINEL}0 @r:c=0.0 @r:c=0.1 @r:c=1.0 @r:c=1.1`],
    };
    await act(async () => {
      const data = { channel: "graphy:panel", type: "snapshot", payload };
      window.dispatchEvent(new dom.MessageEvent("message", { data, source: dom as never }) as unknown as Event);
    });
    const scrub = container.querySelector<HTMLInputElement>(".trace-scrub")!;
    await act(async () => {
      scrub.value = "2";
      scrub.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
    });
    const meta = (): string | undefined => container.querySelector(".trace-meta")?.textContent ?? undefined;
    const step = meta();
    expect(step).toBe("3/5");

    await openDrawer();
    await act(async () => {
      lastDrawer().onChange((prev) => ({ ...prev, layout: { ...prev.layout, showMatrixIndices: !prev.layout.showMatrixIndices } }));
    });
    expect(meta()).toBe(step);
  });
});

describe("App paint", () => {
  it("repaints nodes and edges for node and edge colors but not for the stage background", async () => {
    harness.allowParent = true;
    harness.graphviz = await Graphviz.load();
    await mount();
    await load(LIGHT);
    const payload = {
      cases: ["[1,2,3]"],
      code: "",
      lang: "python3",
      slug: "invert-binary-tree",
      source: "editor",
      at: 1,
      params: [{ name: "root", type: "TreeNode" }],
    };
    await act(async () => {
      const data = { channel: "graphy:panel", type: "snapshot", payload };
      window.dispatchEvent(new dom.MessageEvent("message", { data, source: dom as never }) as unknown as Event);
    });
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(container.querySelectorAll("svg g.node")).toHaveLength(3);
    await openDrawer();

    const change = async (update: Partial<Settings["light"]>): Promise<{ nodes: number; edges: number }> => {
      const counts = { nodes: 0, edges: 0 };
      const previous = options.vnode;
      options.vnode = (vnode: VNode) => {
        const name = typeof vnode.type === "function" ? vnode.type.name : "";
        if (name === "NodeViewImpl") counts.nodes += 1;
        if (name === "EdgeViewImpl") counts.edges += 1;
        previous?.(vnode);
      };
      try {
        await act(async () => {
          lastDrawer().onChange((prev) => ({ ...prev, light: { ...prev.light, ...update } }));
        });
      } finally {
        options.vnode = previous;
      }
      return counts;
    };

    expect(await change({ background: "#fff4e0" })).toEqual({ nodes: 0, edges: 0 });
    expect(container.querySelector<HTMLElement>(".panel")?.style.getPropertyValue("--stage-bg")).toBe("#fff4e0");
    expect(await change({ background: "#0e101f" })).toEqual({ nodes: 3, edges: 2 });
    expect(await change({ background: "#101422" })).toEqual({ nodes: 0, edges: 0 });
    expect(await change({ nodeFill: "#ffffff" })).toEqual({ nodes: 3, edges: 2 });
    expect(container.querySelector("svg g.node ellipse[data-graphy-fill=\"nodeFill\"]")?.getAttribute("fill")).toBe("#ffffff");
    expect(await change({ edgeColor: "#123456" })).toEqual({ nodes: 3, edges: 2 });
    expect(container.querySelector("svg g.edge path")?.getAttribute("stroke")).toBe("#123456");
  });
});
