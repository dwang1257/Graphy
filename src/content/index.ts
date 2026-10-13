import { detectRole, structureKindOf } from "../core/detect.js";
import { parseInputResult } from "../core/parse/value.js";
import { parseSignature } from "../core/signature.js";
import { PANEL_CHANNEL, isPageMessage, type Snapshot } from "../shared/protocol.js";
import { PanelHost } from "./host.js";
import { notifyPageHooks, notifyPageTrace } from "./pageTrace.js";

const PROBLEM_PATH = /^(?:\/contest\/[^/]+)?\/problems\/[^/]+/;
const CHALLENGE_SCRIPT = "script[src*='/cdn-cgi/challenge-platform/'][src*='/orchestrate/']";

let host: PanelHost | null = null;
let pageScript: "absent" | "loading" | "loaded" = "absent";
let hooksEnabled = false;
let traceEnabled = false;
let awaitingStructure = false;

function notifyPageWork(): void {
  notifyPageTrace(traceEnabled);
  notifyPageHooks(hooksEnabled);
}

function injectPageScript(): void {
  pageScript = "loading";
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("injected.js");
  script.async = false;
  script.addEventListener("load", () => {
    script.remove();
    pageScript = "loaded";
    notifyPageWork();
  });
  (document.head ?? document.documentElement).prepend(script);
}

function setPageWork(hooks: boolean, trace: boolean): void {
  hooksEnabled = hooks;
  traceEnabled = trace;
  if (pageScript === "loaded") notifyPageWork();
  else if (pageScript === "absent" && hooks) injectPageScript();
}

function onProblemPage(): boolean {
  return PROBLEM_PATH.test(location.pathname) && document.querySelector(CHALLENGE_SCRIPT) === null;
}

function alive(): boolean {
  if (chrome.runtime?.id) return true;
  shutdown();
  return false;
}

function syncPageWork(): void {
  if (!alive()) return;
  const open = host?.isOpen === true;
  setPageWork(open || awaitingStructure, open);
}

function onOpenChange(): void {
  awaitingStructure = false;
  syncPageWork();
}

function mount(): void {
  if (host) return;
  const created = new PanelHost(chrome.runtime.getURL("src/panel/index.html"), { onOpenChange });
  host = created;
  void created.restored.then((saved) => {
    if (host !== created) return;
    awaitingStructure = !saved && !created.isOpen;
    syncPageWork();
  });
}

function unmount(): void {
  awaitingStructure = false;
  setPageWork(false, false);
  host?.destroy();
  host = null;
}

function hasStructure(snapshot: Snapshot): boolean {
  const parsed = parseInputResult(snapshot.cases[0] ?? "");
  if (parsed.error) return false;
  const params = snapshot.params?.length ? snapshot.params : parseSignature(snapshot.code, snapshot.lang)?.params;
  return parsed.values.some((value, i) => structureKindOf(detectRole(params?.[i], value)) !== undefined);
}

function forward(snapshot: Snapshot): void {
  if (awaitingStructure && hasStructure(snapshot)) host?.open();
  host?.send({ channel: PANEL_CHANNEL, type: "snapshot", payload: snapshot });
}

function clearPanel(): void {
  host?.send({ channel: PANEL_CHANNEL, type: "clear" });
}

function onPageMessage(event: MessageEvent): void {
  if (event.source !== window || event.origin !== location.origin || !alive()) return;
  const data: unknown = event.data;
  if (!isPageMessage(data)) return;
  if (data.type === "clear") clearPanel();
  else forward(data.payload);
}

let path = "";

function onNavigate(): void {
  if (location.pathname === path) return;
  path = location.pathname;
  if (!alive()) return;
  if (onProblemPage()) {
    mount();
    syncPageWork();
  } else {
    clearPanel();
    unmount();
  }
}

function shutdown(): void {
  window.removeEventListener("message", onPageMessage);
  navigation.removeEventListener("currententrychange", onNavigate);
  unmount();
}

window.addEventListener("message", onPageMessage);

chrome.runtime.onMessage.addListener((message: { type?: string }) => {
  if (message?.type !== "graphy:toggle" || !onProblemPage()) return;
  if (!host) mount();
  else host.toggle();
});

function start(): void {
  path = location.pathname;
  if (onProblemPage()) mount();
  navigation.addEventListener("currententrychange", onNavigate);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
