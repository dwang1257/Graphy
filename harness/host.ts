import { installChromeShim } from "./chromeShim.js";
import { SAMPLES, isSampleName, type SampleName } from "./samples.js";
import { PANEL_CHANNEL, isPanelMessage, isToPanel, type FromPanel, type Snapshot, type ToPanel } from "../src/shared/protocol.js";
import { THEME_MODES, type Theme, type ThemeMode } from "../src/settings/schema.js";
import { DEFAULT_PANEL, loadSettings, onSettingsChanged, readPanelState, saveSettings, type PanelState } from "../src/settings/storage.js";
import type { Box } from "../src/content/shellLayout.js";
import { PanelHost } from "../src/content/host.js";
import { readPageTheme } from "../src/content/pageTheme.js";

installChromeShim();

type LogEntry = { at: number; direction: "in" | "out"; message: FromPanel | ToPanel };

const SIZES: Array<[number, number]> = [
  [280, 420],
  [460, 520],
  [720, 900],
];

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing #${id}`);
  return found;
}

const bar = element("bar", HTMLElement);
const status = element("status", HTMLDivElement);
const logList = element("log", HTMLOListElement);

const log: LogEntry[] = [];
let ready = false;
let readyWaiters: Array<() => void> = [];
let state: PanelState = { ...DEFAULT_PANEL };
let mode: ThemeMode = "auto";
let activeSample: SampleName | null = null;
let frame: HTMLIFrameElement | null = null;

function record(direction: LogEntry["direction"], message: FromPanel | ToPanel): void {
  log.push({ at: Date.now(), direction, message });
  if (log.length > 200) log.shift();
  const item = document.createElement("li");
  item.className = direction;
  const detail = message.type === "snapshot" ? message.payload.slug : JSON.stringify({ ...message, channel: undefined });
  item.textContent = `${direction === "in" ? "<-" : "->"} ${message.type} ${detail}`;
  logList.prepend(item);
  while (logList.children.length > 50) logList.lastElementChild?.remove();
}

function box(): Box {
  const rect = frame?.getBoundingClientRect() ?? new DOMRect();
  return { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) };
}

function renderStatus(): void {
  status.dataset.ready = String(ready);
  const shown = box();
  const clamped = shown.width !== state.width || shown.height !== state.height;
  const flags = host.isOpen
    ? [`${shown.width}×${shown.height}`, clamped ? `requested ${state.width}×${state.height}` : "", state.shrunk ? "shrunk" : ""]
    : ["closed"];
  status.textContent = [ready ? "ready" : "waiting", ...flags].filter(Boolean).join(" · ");
  for (const button of bar.querySelectorAll<HTMLButtonElement>("button[data-size]")) {
    button.setAttribute("aria-pressed", String(button.dataset.size === `${state.width}x${state.height}`));
  }
  for (const button of bar.querySelectorAll<HTMLButtonElement>("button[data-sample]")) {
    button.setAttribute("aria-pressed", String(button.dataset.sample === activeSample));
  }
  const shrinkButton = bar.querySelector<HTMLButtonElement>("button[data-action=shrink]");
  shrinkButton?.setAttribute("aria-pressed", String(state.shrunk));
  const modeButton = bar.querySelector<HTMLButtonElement>("button[data-action=mode]");
  if (modeButton) modeButton.textContent = `Theme: ${mode}`;
  const pageButton = bar.querySelector<HTMLButtonElement>("button[data-action=page]");
  if (pageButton) pageButton.textContent = `Page: ${readPageTheme()}`;
  const logButton = bar.querySelector<HTMLButtonElement>("button[data-action=log]");
  logButton?.setAttribute("aria-pressed", String(!logList.hidden));
}

function clickPanel(selector: string): void {
  frame?.contentDocument?.querySelector<HTMLButtonElement>(selector)?.click();
}

function setShrunk(shrunk: boolean): void {
  clickPanel(`button[aria-label="${shrunk ? "Shrink" : "Expand"} panel"]`);
}

function resize(width: number, height: number): void {
  state = { ...state, width, height };
  host.resize(width, height);
  renderStatus();
}

function reloadPanel(): void {
  ready = false;
  renderStatus();
  frame?.contentWindow?.location.reload();
}

function setActiveSample(name: SampleName | null): void {
  activeSample = name;
  const url = new URL(location.href);
  if (name) url.searchParams.set("sample", name);
  else url.searchParams.delete("sample");
  history.replaceState(null, "", url);
}

function sendSnapshot(input: SampleName | Snapshot): Snapshot {
  const payload = typeof input === "string" ? SAMPLES[input].build() : input;
  setActiveSample(typeof input === "string" ? input : null);
  host.send({ channel: PANEL_CHANNEL, type: "snapshot", payload });
  renderStatus();
  return payload;
}

function clear(): void {
  setActiveSample(null);
  host.send({ channel: PANEL_CHANNEL, type: "clear" });
  renderStatus();
}

async function setPanelMode(next: ThemeMode): Promise<void> {
  const settings = await loadSettings();
  await saveSettings({ ...settings, mode: next });
  mode = next;
  renderStatus();
}

function setPage(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
  try {
    localStorage.setItem("graphyHarness:page", theme);
  } catch {}
  renderStatus();
}

function nextMode(): ThemeMode {
  return THEME_MODES[(THEME_MODES.indexOf(mode) + 1) % THEME_MODES.length] ?? "auto";
}

async function resetStorage(): Promise<void> {
  await Promise.all([chrome.storage.sync.clear(), chrome.storage.local.clear()]);
  location.reload();
}

function whenReady(): Promise<void> {
  if (ready) return Promise.resolve();
  return new Promise((resolvePromise) => readyWaiters.push(resolvePromise));
}

window.addEventListener("message", (event) => {
  const data: unknown = event.data;
  const panel = event.source;
  if (event.origin !== location.origin || !isPanelMessage(data) || !panel || !("frameElement" in panel)) return;
  record("in", data);
  if (data.type === "setShrunk") state = { ...state, shrunk: data.shrunk };
  if (data.type !== "ready") return renderStatus();
  ready = true;
  if (panel.frameElement instanceof HTMLIFrameElement) frame = panel.frameElement;
  panel.addEventListener("message", (sent) => {
    if (sent.source === window && isToPanel(sent.data)) record("out", sent.data);
  });
  for (const resolveWaiter of readyWaiters) resolveWaiter();
  readyWaiters = [];
  renderStatus();
});

try {
  document.documentElement.classList.toggle("dark", localStorage.getItem("graphyHarness:page") === "dark");
} catch {}

const host = new PanelHost(new URL("/harness/panel.html", location.href).href, {
  topInset: () => bar.getBoundingClientRect().bottom,
  onOpenChange: renderStatus,
});

function button(parentId: string, label: string, onClick: () => void, data: Record<string, string>): void {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = label;
  Object.assign(node.dataset, data);
  node.addEventListener("click", onClick);
  element(parentId, HTMLDivElement).append(node);
}

for (const [width, height] of SIZES) {
  button("sizes", `${width}×${height}`, () => resize(width, height), { size: `${width}x${height}` });
}
for (const [name, sample] of Object.entries(SAMPLES)) {
  if (isSampleName(name)) button("samples", sample.label, () => sendSnapshot(name), { sample: name });
}
button("samples", "Clear", clear, { action: "clear" });
button("actions", "Shrink", () => clickPanel('button[aria-label="Shrink panel"], button[aria-label="Expand panel"]'), { action: "shrink" });
button("actions", "Theme", () => void setPanelMode(nextMode()), { action: "mode" });
button("actions", "Page", () => setPage(readPageTheme() === "dark" ? "light" : "dark"), { action: "page" });
button("actions", "Reload", reloadPanel, { action: "reload" });
button("actions", "Reset storage", () => void resetStorage(), { action: "reset" });
button("actions", "Log", () => {
  logList.hidden = !logList.hidden;
  renderStatus();
}, { action: "log" });
window.addEventListener("resize", renderStatus);
chrome.storage.onChanged.addListener((_changes, area) => {
  if (area === "local") void readPanelState().then((saved) => {
    if (saved) state = saved;
    renderStatus();
  });
});

const harness = {
  samples: Object.keys(SAMPLES) as SampleName[],
  sendSnapshot,
  clear,
  resize,
  setShrunk,
  open: () => host.open(),
  close: () => host.close(),
  setPanelMode,
  setPage,
  reloadPanel,
  resetStorage,
  whenReady,
  get ready() {
    return ready;
  },
  get state(): PanelState {
    return { ...state };
  },
  get box(): Box {
    return box();
  },
  get messages(): LogEntry[] {
    return [...log];
  },
  get frame(): HTMLIFrameElement | null {
    return frame;
  },
  get panelDocument(): Document | null {
    return frame?.contentDocument ?? null;
  },
};

declare global {
  interface Window {
    graphyHarness: typeof harness;
  }
}

window.graphyHarness = harness;

await host.restored;
state = (await readPanelState()) ?? state;
host.open();
let current = await loadSettings();
mode = current.mode;
onSettingsChanged((update) => {
  current = update(current);
  mode = current.mode;
  renderStatus();
});
const initial = new URL(location.href).searchParams.get("sample") ?? "tree";
if (isSampleName(initial)) sendSnapshot(initial);
else renderStatus();
