import { Window } from "happy-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { PANEL_CHANNEL, type FromPanel, type Snapshot, type ToPanel } from "../shared/protocol.js";
import type { ThemeMode } from "../settings/schema.js";
import type { PanelState } from "../settings/storage.js";
import type { PanelHostOptions } from "./host.js";

const storage = vi.hoisted(() => ({
  initial: null as PanelState | null,
  mode: "auto" as ThemeMode,
  saved: [] as PanelState[],
}));

vi.mock("../settings/storage.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../settings/storage.js")>();
  return {
    ...actual,
    readPanelState: () => Promise.resolve(storage.initial),
    readThemeMode: () => Promise.resolve(storage.mode),
    savePanelState: (state: PanelState) => {
      storage.saved.push({ ...state });
      return Promise.resolve();
    },
  };
});

const { PanelHost } = await import("./host.js");

const FRAME_URL = "chrome-extension://graphy/src/panel/index.html";

const snapshot = (at: number): Snapshot => ({ cases: ["[1]"], code: "", lang: "cpp", slug: "two-sum", source: "editor", at });

let dom: Window;
let frames: Array<FrameRequestCallback | undefined>;
let idle: Array<IdleRequestCallback | undefined>;

function runIdle(): void {
  const pending = idle;
  idle = [];
  for (const callback of pending) callback?.({ didTimeout: false, timeRemaining: () => 50 });
}

function runFrame(): void {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback?.(0);
}

beforeEach(() => {
  dom = new Window({
    width: 1200,
    height: 800,
    settings: { disableCSSFileLoading: true, handleDisabledFileLoadingAsSuccess: true },
  });
  frames = [];
  idle = [];
  Object.assign(dom, {
    requestIdleCallback: (callback: IdleRequestCallback) => idle.push(callback),
    cancelIdleCallback: (id: number) => {
      idle[id - 1] = undefined;
    },
  });
  storage.initial = null;
  storage.mode = "auto";
  storage.saved = [];
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("HTMLElement", dom.HTMLElement);
  vi.stubGlobal("HTMLButtonElement", dom.HTMLButtonElement);
  vi.stubGlobal("MessageEvent", dom.MessageEvent);
  vi.stubGlobal("MutationObserver", dom.MutationObserver);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    frames[id - 1] = undefined;
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await dom.happyDOM.close();
});

async function readyHost(options: PanelHostOptions = {}, beforeRestore?: (root: ShadowRoot) => void) {
  const attachShadow = HTMLElement.prototype.attachShadow;
  let root: ShadowRoot | undefined;
  const spy = vi.spyOn(HTMLElement.prototype, "attachShadow").mockImplementation(function (this: HTMLElement, init) {
    root = attachShadow.call(this, init);
    return root;
  });
  const host = new PanelHost(FRAME_URL, options);
  spy.mockRestore();
  if (root) beforeRestore?.(root);
  await host.restored;
  const frame = root?.querySelector("iframe");
  const shadow = root;
  if (!shadow || !frame?.contentWindow) throw new Error("no frame window");
  const delivered: ToPanel[] = [];
  vi.spyOn(frame.contentWindow, "postMessage").mockImplementation((message: unknown) => {
    delivered.push(message as ToPanel);
  });
  const fromPanel = (data: FromPanel) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        data,
        origin: "chrome-extension://graphy",
        source: frame.contentWindow,
      }),
    );
  const signalReady = () => fromPanel({ channel: PANEL_CHANNEL, type: "ready" });
  const find = <T extends Element>(selector: string): T => {
    const found = shadow.querySelector<T>(selector);
    if (!found) throw new Error(`missing ${selector}`);
    return found;
  };
  return { host, root: shadow, frame, delivered, signalReady, fromPanel, find };
}

async function openHost(state: Partial<PanelState> = {}) {
  storage.initial = { left: 100, bottom: 160, width: 460, height: 520, open: true, shrunk: false, ...state };
  const ctx = await readyHost();
  const layer = ctx.find<HTMLDivElement>(".layer");
  const shell = ctx.find<HTMLDivElement>(".shell");
  const resizeHit = (corner: string) => ctx.find<HTMLButtonElement>(`.resize-hit[data-corner="${corner}"]`);
  const move = (dx: number, dy: number) => ctx.fromPanel({ channel: PANEL_CHANNEL, type: "move", dx, dy });
  const persist = () => ctx.fromPanel({ channel: PANEL_CHANNEL, type: "persist" });
  return { ...ctx, layer, shell, resizeHit, move, persist };
}

function spyStyleWrites(...elements: HTMLElement[]): Array<[string, string]> {
  const writes: Array<[string, string]> = [];
  for (const el of elements) {
    const setProperty = el.style.setProperty.bind(el.style);
    vi.spyOn(el.style, "setProperty").mockImplementation((prop: string, value: string | null) => {
      writes.push([prop, value ?? ""]);
      setProperty(prop, value);
    });
  }
  return writes;
}

function pointer(type: string, clientX: number, clientY: number): Event {
  return new dom.PointerEvent(type, { button: 0, pointerId: 1, clientX, clientY }) as unknown as Event;
}

test("a clear queued after a snapshot wins when the panel becomes ready", async () => {
  const { host, delivered, signalReady } = await readyHost();
  host.send({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(1) });
  host.send({ channel: PANEL_CHANNEL, type: "clear" });
  signalReady();
  expect(delivered.map((message) => message.type)).toEqual(["clear", "shrunk", "theme"]);
  host.destroy();
});

test("the latest snapshot queued after a clear is replayed without blanking the panel", async () => {
  const { host, delivered, signalReady } = await readyHost();
  host.send({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(1) });
  host.send({ channel: PANEL_CHANNEL, type: "clear" });
  host.send({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(2) });
  signalReady();
  expect(delivered).toEqual([
    { channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(2) },
    { channel: PANEL_CHANNEL, type: "shrunk", shrunk: false },
    { channel: PANEL_CHANNEL, type: "theme", theme: "light" },
  ]);
  host.destroy();
});

test("a reloaded panel gets the last content again on its next ready", async () => {
  const { host, delivered, signalReady } = await readyHost();
  signalReady();
  host.send({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(1) });
  delivered.length = 0;
  signalReady();
  expect(delivered.map((message) => message.type)).toEqual(["snapshot", "shrunk", "theme"]);
  expect(delivered[0]).toEqual({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot(1) });
  host.destroy();
});

test("restored reports whether a panel state was saved", async () => {
  const fresh = await readyHost();
  await expect(fresh.host.restored).resolves.toBe(false);
  fresh.host.destroy();
  const saved = await openHost();
  await expect(saved.host.restored).resolves.toBe(true);
  saved.host.destroy();
});

test("passes the page theme to the panel in its URL", async () => {
  dom.document.documentElement.className = "dark";
  const { host, frame } = await readyHost();
  expect(frame.getAttribute("src")).toBeNull();
  host.open();
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=dark&mode=auto`);
  host.destroy();
});

test("passes the saved theme mode next to the page theme once restored", async () => {
  dom.document.documentElement.className = "dark";
  storage.mode = "light";
  const { host, frame } = await readyHost();
  host.open();
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=dark&mode=light`);
  host.destroy();
});

test("omits the theme mode when the frame loads before restore", async () => {
  dom.document.documentElement.className = "dark";
  storage.mode = "light";
  const { host, frame } = await readyHost({}, (root) =>
    root.querySelector<HTMLButtonElement>(".launcher")?.dispatchEvent(new dom.PointerEvent("pointerenter") as unknown as Event),
  );
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=dark`);
  host.destroy();
});

test("preloads the hidden panel once the page is idle after restore", async () => {
  dom.document.documentElement.className = "dark";
  const { host, frame, find } = await readyHost();
  expect(frame.getAttribute("src")).toBeNull();
  runIdle();
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=dark&mode=auto`);
  expect(find<HTMLDivElement>(".shell").dataset.open).toBe("false");
  expect(host.isOpen).toBe(false);
  host.destroy();
});

test("preloads the panel when the pointer reaches the launcher", async () => {
  const { host, frame, find } = await readyHost();
  find<HTMLButtonElement>(".launcher").dispatchEvent(new dom.PointerEvent("pointerenter") as unknown as Event);
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=light&mode=auto`);
  expect(host.isOpen).toBe(false);
  host.destroy();
});

test("destroy cancels the idle preload", async () => {
  const { host, frame } = await readyHost();
  host.destroy();
  runIdle();
  expect(frame.getAttribute("src")).toBeNull();
});

test("a launcher click before the saved state loads keeps the panel open", async () => {
  storage.initial = { left: 100, bottom: 160, width: 460, height: 520, open: false, shrunk: false };
  const opened: boolean[] = [];
  const { host, frame, find } = await readyHost({ onOpenChange: (open) => opened.push(open) }, (root) =>
    root.querySelector<HTMLButtonElement>(".launcher")?.click(),
  );
  const shell = find<HTMLDivElement>(".shell");
  expect(host.isOpen).toBe(true);
  expect(opened).toEqual([true]);
  expect(frame.getAttribute("src")).toBe(`${FRAME_URL}#theme=light`);
  expect(shell.dataset.open).toBe("true");
  expect([shell.style.left, shell.style.top]).toEqual(["100px", "120px"]);
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ left: 100, bottom: 160, open: true });
  host.destroy();
});

test("follows the page theme in its own chrome and tells the ready panel", async () => {
  dom.document.documentElement.className = "dark";
  const { host, root, delivered, signalReady } = await readyHost();
  const element = root.host as HTMLElement;
  expect(element.dataset.theme).toBe("dark");
  signalReady();
  expect(delivered.at(-1)).toEqual({ channel: PANEL_CHANNEL, type: "theme", theme: "dark" });

  dom.document.documentElement.className = "light";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(element.dataset.theme).toBe("light");
  expect(delivered.at(-1)).toEqual({ channel: PANEL_CHANNEL, type: "theme", theme: "light" });

  host.destroy();
  const count = delivered.length;
  dom.document.documentElement.className = "dark";
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(delivered).toHaveLength(count);
});

test("lays out below a top inset", async () => {
  storage.initial = { left: 16, bottom: 56, width: 460, height: 520, open: true, shrunk: false };
  const { host, find, fromPanel } = await readyHost({ topInset: () => 100 });
  const shell = find<HTMLDivElement>(".shell");
  expect(find<HTMLDivElement>(".layer").style.top).toBe("100px");
  expect(shell.style.top).toBe(`${800 - 100 - 520 - 56}px`);
  fromPanel({ channel: PANEL_CHANNEL, type: "move", dx: 0, dy: -5000 });
  fromPanel({ channel: PANEL_CHANNEL, type: "persist" });
  expect(shell.style.top).toBe("0px");
  host.destroy();
});

test("resize keeps the requested size and clamps only what is drawn", async () => {
  const { host, shell } = await openHost();
  host.resize(720, 900);
  expect([shell.style.width, shell.style.height]).toEqual(["720px", "800px"]);
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ width: 720, height: 900 });
  host.destroy();
});

test("drags the shell with one transform per frame and commits left and top on persist", async () => {
  const { host, layer, shell, resizeHit, move, persist } = await openHost();
  expect(shell.style.left).toBe("100px");
  expect(shell.style.top).toBe("120px");
  const cornerLeft = resizeHit("ne").style.left;

  const writes = spyStyleWrites(layer, shell, resizeHit("ne"));
  move(5, 3);
  move(7, 2);
  expect(writes).toEqual([]);
  expect(frames).toHaveLength(1);

  runFrame();
  expect(writes).toEqual([["transform", "translate3d(12px, 5px, 0px)"]]);
  expect(shell.style.left).toBe("100px");
  expect(shell.style.top).toBe("120px");
  expect(resizeHit("ne").style.left).toBe(cornerLeft);

  writes.length = 0;
  persist();
  expect(shell.style.left).toBe("112px");
  expect(shell.style.top).toBe("125px");
  expect(layer.style.transform).toBe("");
  expect(resizeHit("ne").style.left).toBe(`${Number.parseFloat(cornerLeft) + 12}px`);
  expect(writes.map(([prop]) => prop).sort()).toEqual(["left", "left", "top", "top", "transform"]);
  host.destroy();
});

test("persist applies moves that have not been painted yet", async () => {
  const { host, layer, shell, move, persist } = await openHost();
  move(-20, 10);
  persist();
  expect(frames.filter(Boolean)).toHaveLength(0);
  expect(shell.style.left).toBe("80px");
  expect(shell.style.top).toBe("130px");
  expect(layer.style.transform).toBe("");
  host.destroy();
});

test("clamps drag moves to the viewport", async () => {
  const { host, layer, shell, move, persist } = await openHost();
  move(5000, -5000);
  runFrame();
  expect(layer.style.transform).toBe(`translate3d(${1200 - 460 - 100}px, -120px, 0px)`);
  persist();
  expect(shell.style.left).toBe(`${1200 - 460}px`);
  expect(shell.style.top).toBe("0px");
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ left: 1200 - 460, bottom: 800 - 520, width: 460, height: 520 });
  host.destroy();
});

test("skips style and attribute writes when nothing changed", async () => {
  const { host, layer, shell, frame, resizeHit, persist } = await openHost();
  const writes = spyStyleWrites(layer, shell, frame, resizeHit("se"));
  const setAttribute = vi.spyOn(resizeHit("se"), "setAttribute");
  persist();
  window.dispatchEvent(new dom.Event("resize") as unknown as Event);
  expect(writes).toEqual([]);
  expect(setAttribute).not.toHaveBeenCalled();
  host.destroy();
});

test("throttles live resize to one layout per animation frame", async () => {
  const { host, shell, frame, resizeHit } = await openHost();
  const hit = resizeHit("se");
  hit.dispatchEvent(pointer("pointerdown", 560, 640));
  const writes = spyStyleWrites(shell, frame);

  hit.dispatchEvent(pointer("pointermove", 570, 650));
  hit.dispatchEvent(pointer("pointermove", 600, 660));
  hit.dispatchEvent(pointer("pointermove", 620, 680));
  expect(writes).toEqual([]);
  expect(frames).toHaveLength(1);

  runFrame();
  expect(shell.style.width).toBe("520px");
  expect(shell.style.height).toBe("560px");
  expect(frame.style.width).toBe("520px");
  expect(frame.style.height).toBe("560px");
  expect(writes.map(([prop]) => prop).sort()).toEqual(["height", "height", "width", "width"]);

  hit.dispatchEvent(pointer("pointermove", 640, 690));
  hit.dispatchEvent(pointer("pointerup", 650, 700));
  expect(frames.filter(Boolean)).toHaveLength(0);
  expect(shell.style.width).toBe("550px");
  expect(shell.style.height).toBe("580px");
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ left: 100, bottom: 800 - 120 - 580, width: 550, height: 580 });
  host.destroy();
});

test("a cancelled resize keeps the last tracked pointer position", async () => {
  const { host, shell, resizeHit } = await openHost();
  const hit = resizeHit("nw");
  hit.dispatchEvent(pointer("pointerdown", 100, 120));
  hit.dispatchEvent(pointer("pointermove", 80, 100));
  hit.dispatchEvent(pointer("pointercancel", 0, 0));
  expect(shell.style.left).toBe("80px");
  expect(shell.style.top).toBe("100px");
  expect(shell.style.width).toBe("480px");
  expect(shell.style.height).toBe("540px");
  host.destroy();
});

test("keeps resize hit areas labelled and positioned over the shell", async () => {
  const { host, root, resizeHit } = await openHost();
  expect(root.querySelector(".shrink-hit")).toBeNull();
  expect(resizeHit("se").style.left).toBe(`${100 + 460 - 4}px`);
  expect(resizeHit("se").style.top).toBe(`${120 + 520 - 4}px`);
  expect(resizeHit("nw").style.left).toBe(`${100 - 12}px`);
  expect(resizeHit("nw").style.top).toBe(`${120 - 12}px`);
  expect(resizeHit("nw").getAttribute("aria-label")).toBe("Resize panel from top left");
  host.destroy();
});

test("shrinks through the panel's own titlebar button", async () => {
  const { host, delivered, fromPanel, signalReady } = await openHost();
  signalReady();
  delivered.length = 0;
  fromPanel({ channel: PANEL_CHANNEL, type: "setShrunk", shrunk: true });
  expect(delivered).toEqual([{ channel: PANEL_CHANNEL, type: "shrunk", shrunk: true }]);
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ shrunk: true });
  host.destroy();
});

test("does not load remote fonts into the host page", async () => {
  const { host, root, find } = await readyHost();
  expect(root.querySelector("link")).toBeNull();
  expect(find<HTMLStyleElement>("style").textContent).not.toMatch(/fonts\.googleapis|text-transform/);
  expect(find<HTMLButtonElement>(".launcher").textContent).toBe("Graphy");
  host.destroy();
});

test("pins the launcher to the bottom right corner", async () => {
  const { host, find } = await readyHost();
  const launcherRule = /\.launcher \{([^}]*)\}/.exec(find<HTMLStyleElement>("style").textContent ?? "")?.[1] ?? "";
  expect(launcherRule).toMatch(/\bright: 10px;/);
  expect(launcherRule).toMatch(/\bbottom: 10px;/);
  expect(launcherRule).not.toMatch(/\bleft:/);
  host.destroy();
});

function resizeWindow(width: number, height: number): void {
  dom.happyDOM.setViewport({ width, height });
  window.dispatchEvent(new dom.Event("resize") as unknown as Event);
}

test("keeps the panel anchored to the bottom left as the window resizes, before and after a drag", async () => {
  storage.initial = { left: 16, bottom: 56, width: 460, height: 520, open: true, shrunk: false };
  const { host, find, fromPanel } = await readyHost();
  const shell = find<HTMLDivElement>(".shell");
  expect([shell.style.left, shell.style.top]).toEqual(["16px", `${800 - 520 - 56}px`]);
  resizeWindow(1440, 900);
  expect([shell.style.left, shell.style.top]).toEqual(["16px", `${900 - 520 - 56}px`]);
  fromPanel({ channel: PANEL_CHANNEL, type: "move", dx: 50, dy: -30 });
  fromPanel({ channel: PANEL_CHANNEL, type: "persist" });
  expect([shell.style.left, shell.style.top]).toEqual(["66px", `${900 - 520 - 86}px`]);
  resizeWindow(1200, 1000);
  expect([shell.style.left, shell.style.top]).toEqual(["66px", `${1000 - 520 - 86}px`]);
  host.destroy();
});

test("returns to the saved geometry after a temporary window shrink", async () => {
  const { host, shell, persist } = await openHost({ left: 700, bottom: 30 });
  resizeWindow(800, 600);
  expect([shell.style.left, shell.style.top, shell.style.width, shell.style.height]).toEqual(["340px", "50px", "460px", "520px"]);
  resizeWindow(700, 400);
  expect([shell.style.left, shell.style.top, shell.style.height]).toEqual(["240px", "0px", "400px"]);
  persist();
  resizeWindow(1200, 800);
  expect([shell.style.left, shell.style.top, shell.style.width, shell.style.height]).toEqual(["700px", "250px", "460px", "520px"]);
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ left: 700, bottom: 30, width: 460, height: 520 });
  host.destroy();
});

test("a shrunk title bar can park at the bottom edge and expanding re-clamps the full panel", async () => {
  const { host, shell, move, persist, fromPanel } = await openHost({ shrunk: true });
  move(0, 5000);
  persist();
  expect(shell.style.top).toBe("760px");
  fromPanel({ channel: PANEL_CHANNEL, type: "setShrunk", shrunk: false });
  expect(shell.style.top).toBe(`${800 - 520}px`);
  await dom.happyDOM.waitUntilComplete();
  fromPanel({ channel: PANEL_CHANNEL, type: "setShrunk", shrunk: true });
  expect(shell.style.top).toBe("760px");
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ bottom: 40 - 520, shrunk: true });
  host.destroy();
});

test("rounds the panel position when a drag ends", async () => {
  const { host, shell, move, persist } = await openHost();
  move(0.4, 15.609);
  persist();
  expect([shell.style.left, shell.style.top]).toEqual(["100px", "136px"]);
  await dom.happyDOM.waitUntilComplete();
  expect(storage.saved.at(-1)).toMatchObject({ left: 100, bottom: 800 - 520 - 136 });
  host.destroy();
});

test("a resize whose release never reaches the hit ends on the window pointerup", async () => {
  const { host, shell, resizeHit } = await openHost();
  const hit = resizeHit("se");
  hit.dispatchEvent(pointer("pointerdown", 558, 638));
  window.dispatchEvent(pointer("pointerup", 558, 638));
  hit.dispatchEvent(pointer("pointerdown", 560, 640));
  hit.dispatchEvent(pointer("pointermove", 410, 490));
  hit.dispatchEvent(pointer("pointerup", 410, 490));
  expect([shell.style.width, shell.style.height]).toEqual(["310px", "370px"]);
  host.destroy();
});

test("a resize ends when the hit loses pointer capture", async () => {
  const { host, shell, resizeHit } = await openHost();
  const hit = resizeHit("se");
  hit.dispatchEvent(pointer("pointerdown", 558, 638));
  hit.dispatchEvent(pointer("pointermove", 578, 658));
  hit.dispatchEvent(pointer("lostpointercapture", 0, 0));
  expect([shell.style.width, shell.style.height]).toEqual(["480px", "540px"]);
  hit.dispatchEvent(pointer("pointerdown", 580, 660));
  hit.dispatchEvent(pointer("pointermove", 430, 510));
  hit.dispatchEvent(pointer("pointerup", 430, 510));
  expect([shell.style.width, shell.style.height]).toEqual(["330px", "390px"]);
  host.destroy();
});

test("a stale resize is committed instead of blocking the next press", async () => {
  const { host, shell, resizeHit } = await openHost();
  resizeHit("se").dispatchEvent(pointer("pointerdown", 558, 638));
  resizeHit("nw").dispatchEvent(pointer("pointerdown", 100, 120));
  resizeHit("nw").dispatchEvent(pointer("pointerup", 150, 170));
  expect([shell.style.left, shell.style.top, shell.style.width, shell.style.height]).toEqual(["150px", "170px", "410px", "470px"]);
  host.destroy();
});

test("renders below LeetCode's modal layer", async () => {
  const { host, find } = await readyHost();
  const css = find<HTMLStyleElement>("style").textContent ?? "";
  const zIndexes = [...css.matchAll(/z-index:\s*(\d+)/g)].map((match) => Number(match[1]));
  expect(Math.max(...zIndexes)).toBeLessThan(40);
  host.destroy();
});
