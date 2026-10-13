import { PANEL_CHANNEL, isPanelMessage, type ToPanel } from "../shared/protocol.js";
import type { Theme, ThemeMode } from "../settings/schema.js";
import { DEFAULT_PANEL, readPanelState, readThemeMode, savePanelState, type PanelState } from "../settings/storage.js";
import { watchPageTheme } from "./pageTheme.js";
import {
  RESIZE_CORNERS,
  RESIZE_HIT_PX,
  SHRINK_EASE,
  SHRINK_MS,
  applyShellStyles,
  clampPanelBox,
  clipAnimation,
  createStyleWriter,
  anchoredBox,
  anchorOf,
  liveResizeRect,
  resizeHitPosition,
  roundBox,
  shellClipPath,
  type Box,
  type ResizeCorner,
} from "./shellLayout.js";

const HOST_ID = "graphy-root";

type Resize = {
  start: Box;
  corner: ResizeCorner;
  hit: HTMLButtonElement;
  pointerId: number;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
};

export interface PanelHostOptions {
  onOpenChange?: (open: boolean) => void;
  topInset?: () => number;
}

const LAUNCHER_INSET_PX = 10;
const PRELOAD_TIMEOUT_MS = 1500;

const STYLE = `
:host {
  all: initial;
  --color-paper: oklch(99% 0.004 250);
  --color-ink: oklch(22% 0.02 255);
  --color-accent: oklch(46% 0.18 305);
  --color-accent-ink: oklch(98% 0.012 305);
  --color-focus: oklch(48% 0.2 305);
  --color-edge: oklch(60% 0.01 255 / 0.45);
  --color-panel: oklch(96% 0.018 72);
  --font-body: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
:host([data-theme="dark"]) {
  --color-paper: oklch(21% 0.006 80);
  --color-ink: oklch(96% 0.008 80);
  --color-accent: oklch(78% 0.14 305);
  --color-accent-ink: oklch(22% 0.01 80);
  --color-focus: oklch(80% 0.16 305);
  --color-edge: oklch(70% 0.008 80 / 0.32);
  --color-panel: oklch(26% 0.006 80);
}
.layer {
  position: fixed;
  z-index: 39;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  transform: translate3d(0, 0, 0);
}
.shell {
  position: fixed;
  z-index: 0;
  border: 0;
  overflow: hidden;
  background: var(--color-panel);
  display: none;
}
.shell[data-open="true"] { display: block; }
.shell::after {
  content: "";
  position: absolute;
  inset: 0;
  box-shadow: inset 0 0 0 1px var(--color-edge);
  pointer-events: none;
}
.shell iframe {
  position: absolute;
  top: 0;
  left: 0;
  border: 0;
  display: block;
  transform: translateZ(0);
}
.resize-hit {
  appearance: none;
  -webkit-appearance: none;
  position: fixed;
  z-index: 1;
  padding: 0;
  border: 0;
  background: transparent;
  touch-action: none;
  width: ${RESIZE_HIT_PX}px;
  height: ${RESIZE_HIT_PX}px;
  cursor: nwse-resize;
}
.resize-hit[data-corner="ne"],
.resize-hit[data-corner="sw"] { cursor: nesw-resize; }
.resize-hit[hidden] { display: none; }
.launcher {
  appearance: none;
  -webkit-appearance: none;
  position: fixed;
  z-index: 39;
  right: ${LAUNCHER_INSET_PX}px;
  bottom: ${LAUNCHER_INSET_PX}px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-ink);
  font: 600 12px/34px var(--font-body);
  letter-spacing: 0;
  cursor: pointer;
  box-shadow: 0 2px 8px oklch(0% 0 0 / 0.24);
}
@media (hover: hover) {
  .launcher:hover { background: var(--color-ink); border-color: var(--color-ink); color: var(--color-paper); }
}
.launcher:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
.launcher:active { transform: translateY(1px); }
.launcher[hidden] { display: none; }
`;

const RESIZE_LABELS: Record<ResizeCorner, string> = {
  nw: "Resize panel from top left",
  ne: "Resize panel from top right",
  sw: "Resize panel from bottom left",
  se: "Resize panel from bottom right",
};

function makeDiv(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function makeButton(className: string, label?: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.className = className;
  el.type = "button";
  if (label) el.setAttribute("aria-label", label);
  return el;
}

function makeResizeHit(corner: ResizeCorner): HTMLButtonElement {
  const hit = makeButton("resize-hit", RESIZE_LABELS[corner]);
  hit.dataset.corner = corner;
  return hit;
}

function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

export class PanelHost {
  private readonly host = document.createElement("div");
  private readonly root: ShadowRoot;
  private readonly frameOrigin: string;
  private readonly write = createStyleWriter();
  private readonly layer = makeDiv("layer");
  private readonly shell = makeDiv("shell");
  private readonly frame = document.createElement("iframe");
  private readonly resizeHits: Record<ResizeCorner, HTMLButtonElement> = {
    nw: makeResizeHit("nw"),
    ne: makeResizeHit("ne"),
    sw: makeResizeHit("sw"),
    se: makeResizeHit("se"),
  };
  private readonly launcher = makeButton("launcher");
  private resizing: Resize | null = null;
  private state: PanelState = { ...DEFAULT_PANEL };
  private painted = { x: 0, y: 0 };
  private ready = false;
  private content: ToPanel | null = null;
  private saveTimer: number | undefined;
  private clipAnim: Animation | undefined;
  private clipSettled = true;
  private resizeRaf: number | null = null;
  private moveRaf: number | null = null;
  private pendingDx = 0;
  private pendingDy = 0;
  private theme: Theme = "light";
  private mode: ThemeMode | null = null;
  private openChosen = false;
  private cancelPreload: (() => void) | undefined;
  private readonly stopTheme: () => void;
  readonly restored: Promise<boolean>;

  constructor(
    private frameUrl: string,
    private options: PanelHostOptions = {},
  ) {
    const frameLocation = new URL(frameUrl);
    this.frameOrigin = `${frameLocation.protocol}//${frameLocation.host}`;
    document.getElementById(HOST_ID)?.remove();

    this.host.id = HOST_ID;
    this.host.style.cssText = "all: initial; position: static;";
    this.root = this.host.attachShadow({ mode: "closed" });
    (document.body ?? document.documentElement).appendChild(this.host);

    const style = document.createElement("style");
    style.textContent = STYLE;
    this.shell.dataset.open = "false";
    this.frame.setAttribute("title", "Graphy visualizer");
    this.shell.appendChild(this.frame);
    for (const hit of Object.values(this.resizeHits)) hit.addEventListener("pointerdown", this.onResizePointerDown);
    this.launcher.textContent = "Graphy";
    this.launcher.addEventListener("click", () => this.open());
    this.launcher.addEventListener("pointerenter", this.ensureFrame);
    this.launcher.addEventListener("focus", this.ensureFrame);

    this.layer.append(this.shell, ...RESIZE_CORNERS.map((corner) => this.resizeHits[corner]));
    this.root.append(style, this.layer, this.launcher);
    window.addEventListener("message", this.onMessage);
    window.addEventListener("resize", this.clamp);
    this.stopTheme = watchPageTheme(this.setPageTheme);
    this.restored = this.restore();
  }

  private setPageTheme = (theme: Theme): void => {
    this.theme = theme;
    this.host.dataset.theme = theme;
    if (this.ready) this.send({ channel: PANEL_CHANNEL, type: "theme", theme });
  };

  private async restore(): Promise<boolean> {
    const [saved, mode] = await Promise.all([readPanelState(), readThemeMode()]);
    this.mode = mode;
    const restored = saved ?? DEFAULT_PANEL;
    this.state = { ...restored, open: this.openChosen ? this.state.open : restored.open };
    if (this.state.open) this.ensureFrame();
    else this.schedulePreload();
    this.clamp();
    if (this.ready) this.send({ channel: PANEL_CHANNEL, type: "shrunk", shrunk: this.state.shrunk });
    return saved !== null;
  }

  private schedulePreload(): void {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(this.ensureFrame, { timeout: PRELOAD_TIMEOUT_MS });
      this.cancelPreload = () => window.cancelIdleCallback(id);
      return;
    }
    const id = window.setTimeout(this.ensureFrame, PRELOAD_TIMEOUT_MS);
    this.cancelPreload = () => window.clearTimeout(id);
  }

  private ensureFrame = (): void => {
    if (this.frame.getAttribute("src")) return;
    const mode = this.mode ? `&mode=${this.mode}` : "";
    this.frame.src = `${this.frameUrl}#theme=${this.theme}${mode}`;
  };

  private layout(box: Box = this.clampedBox(), clipPath?: string): void {
    applyShellStyles(this.shell, this.frame, { ...this.state, ...box }, {
      settle: this.clipSettled && this.state.shrunk,
      clipPath: clipPath ?? (this.clipSettled ? undefined : false),
      write: this.write,
    });
    this.painted = { x: box.x, y: box.y };
    this.write(this.layer, { top: `${this.options.topInset?.() ?? 0}px`, transform: "" });
    setHidden(this.launcher, this.state.open);
    this.syncHits(box);
  }

  private paintOffset(): void {
    const box = anchoredBox(this.state, this.viewport());
    const dx = box.x - this.painted.x;
    const dy = box.y - this.painted.y;
    this.write(this.layer, { transform: dx === 0 && dy === 0 ? "" : `translate3d(${dx}px, ${dy}px, 0px)` });
  }

  private apply(): void {
    this.clipAnim?.cancel();
    this.clipAnim = undefined;
    this.clipSettled = true;
    this.layout();
  }

  private setShrunk(shrunk: boolean): void {
    if (this.state.shrunk === shrunk) {
      this.send({ channel: PANEL_CHANNEL, type: "shrunk", shrunk });
      return;
    }
    this.abortResize();
    this.state.shrunk = shrunk;
    const box = this.clampedBox();
    const from = shellClipPath(box.height, !shrunk);
    const to = shellClipPath(box.height, shrunk);
    this.clipAnim?.cancel();
    this.clipSettled = false;
    this.layout(box, from);

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.clipAnim = this.shell.animate(clipAnimation(from, to), {
      duration: reduce ? 0 : SHRINK_MS,
      easing: SHRINK_EASE,
      fill: "forwards",
    });
    this.clipAnim.onfinish = () => {
      this.clipAnim?.cancel();
      if (this.state.shrunk !== shrunk) return;
      this.clipSettled = true;
      this.layout();
    };
    this.send({ channel: PANEL_CHANNEL, type: "shrunk", shrunk });
    this.persist();
  }

  private viewport(): { width: number; height: number } {
    return { width: window.innerWidth, height: window.innerHeight - (this.options.topInset?.() ?? 0) };
  }

  private clampedBox(): Box {
    const viewport = this.viewport();
    return clampPanelBox(anchoredBox(this.state, viewport), viewport, this.state.shrunk);
  }

  private clamp = (): void => {
    if (this.resizing) return;
    this.apply();
  };

  private moveBy(dx: number, dy: number): void {
    if (this.resizing) return;
    const current = this.clampedBox();
    const viewport = this.viewport();
    const next = clampPanelBox({ ...current, x: current.x + dx, y: current.y + dy }, viewport, this.state.shrunk);
    Object.assign(this.state, anchorOf(next, viewport));
    this.paintOffset();
  }

  private syncHits(box: Box): void {
    const hidden = !this.state.open || this.state.shrunk || !this.clipSettled;
    for (const corner of RESIZE_CORNERS) {
      const pos = resizeHitPosition(box, corner, this.viewport());
      const hit = this.resizeHits[corner];
      this.write(hit, { left: `${pos.left}px`, top: `${pos.top}px` });
      setHidden(hit, hidden);
    }
  }

  private listenResize(hit: HTMLButtonElement, on: boolean): void {
    if (on) {
      hit.addEventListener("pointermove", this.onResizePointerMove);
      hit.addEventListener("pointerup", this.onResizePointerUp);
      hit.addEventListener("pointercancel", this.onResizePointerUp);
      hit.addEventListener("lostpointercapture", this.onResizePointerUp);
      window.addEventListener("pointerup", this.onResizePointerUp);
      window.addEventListener("pointercancel", this.onResizePointerUp);
      return;
    }
    hit.removeEventListener("pointermove", this.onResizePointerMove);
    hit.removeEventListener("pointerup", this.onResizePointerUp);
    hit.removeEventListener("pointercancel", this.onResizePointerUp);
    hit.removeEventListener("lostpointercapture", this.onResizePointerUp);
    window.removeEventListener("pointerup", this.onResizePointerUp);
    window.removeEventListener("pointercancel", this.onResizePointerUp);
  }

  private cancelResizeFrame(): void {
    if (this.resizeRaf === null) return;
    cancelAnimationFrame(this.resizeRaf);
    this.resizeRaf = null;
  }

  private abortResize(): void {
    this.cancelResizeFrame();
    const resizing = this.resizing;
    if (!resizing) return;
    this.resizing = null;
    this.listenResize(resizing.hit, false);
    try {
      resizing.hit.releasePointerCapture(resizing.pointerId);
    } catch {}
  }

  private onResizePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.state.shrunk || !this.clipSettled) return;
    this.finishResize();
    const corner = RESIZE_CORNERS.find((candidate) => this.resizeHits[candidate] === event.currentTarget);
    if (!corner) return;
    const hit = this.resizeHits[corner];
    event.preventDefault();
    this.flushMove();
    this.layout();
    try {
      hit.setPointerCapture(event.pointerId);
    } catch {}
    this.resizing = {
      start: this.clampedBox(),
      corner,
      hit,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerX: event.clientX,
      pointerY: event.clientY,
    };
    this.listenResize(hit, true);
  };

  private liveRect(resizing: Resize): Box {
    return liveResizeRect(
      resizing.start,
      resizing.corner,
      { dx: resizing.pointerX - resizing.startX, dy: resizing.pointerY - resizing.startY },
      this.viewport(),
    );
  }

  private trackResizePointer(event: PointerEvent): void {
    if (!this.resizing || (event.type !== "pointermove" && event.type !== "pointerup")) return;
    this.resizing.pointerX = event.clientX;
    this.resizing.pointerY = event.clientY;
  }

  private onResizePointerMove = (event: PointerEvent): void => {
    if (!this.resizing) return;
    this.trackResizePointer(event);
    if (this.resizeRaf !== null) return;
    this.resizeRaf = requestAnimationFrame(() => {
      this.resizeRaf = null;
      if (this.resizing) this.layout(this.liveRect(this.resizing));
    });
  };

  private onResizePointerUp = (event: PointerEvent): void => {
    if (this.resizing?.pointerId !== event.pointerId) return;
    this.trackResizePointer(event);
    this.finishResize();
  };

  private finishResize(): void {
    const resizing = this.resizing;
    if (!resizing) return;
    this.abortResize();
    const box = roundBox(this.liveRect(resizing));
    Object.assign(this.state, { width: box.width, height: box.height }, anchorOf(box, this.viewport()));
    this.persist();
    this.apply();
  }

  private flushMove(): void {
    if (this.moveRaf !== null) {
      cancelAnimationFrame(this.moveRaf);
      this.moveRaf = null;
    }
    if (this.pendingDx === 0 && this.pendingDy === 0) return;
    const dx = this.pendingDx;
    const dy = this.pendingDy;
    this.pendingDx = 0;
    this.pendingDy = 0;
    this.moveBy(dx, dy);
  }

  private persist(): void {
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void savePanelState(this.state), 400);
  }

  private setOpen(open: boolean): void {
    const changed = this.state.open !== open;
    this.openChosen = true;
    this.state.open = open;
    if (open) this.ensureFrame();
    this.apply();
    this.persist();
    if (changed) this.options.onOpenChange?.(open);
  }

  get isOpen(): boolean {
    return this.state.open;
  }

  open(): void {
    this.setOpen(true);
  }

  close(): void {
    this.setOpen(false);
  }

  toggle(): void {
    this.setOpen(!this.state.open);
  }

  resize(width: number, height: number): void {
    Object.assign(this.state, { width, height });
    this.apply();
    this.persist();
  }

  send(message: ToPanel): void {
    if (message.type === "snapshot" || message.type === "clear") this.content = message;
    if (this.ready) this.frame.contentWindow?.postMessage(message, this.frameOrigin);
  }

  destroy(): void {
    this.clipAnim?.cancel();
    this.abortResize();
    window.removeEventListener("message", this.onMessage);
    window.removeEventListener("resize", this.clamp);
    this.stopTheme();
    this.cancelPreload?.();
    if (this.moveRaf !== null) cancelAnimationFrame(this.moveRaf);
    document.getElementById(HOST_ID)?.remove();
  }

  private onMessage = (event: MessageEvent): void => {
    if (event.source !== this.frame.contentWindow || event.origin !== this.frameOrigin) return;
    const data: unknown = event.data;
    if (!isPanelMessage(data)) return;

    switch (data.type) {
      case "ready": {
        this.ready = true;
        if (this.content) this.send(this.content);
        this.send({ channel: PANEL_CHANNEL, type: "shrunk", shrunk: this.state.shrunk });
        this.send({ channel: PANEL_CHANNEL, type: "theme", theme: this.theme });
        break;
      }
      case "close":
        this.close();
        break;
      case "move":
        this.pendingDx += data.dx;
        this.pendingDy += data.dy;
        if (this.moveRaf !== null) break;
        this.moveRaf = requestAnimationFrame(() => {
          this.moveRaf = null;
          this.flushMove();
        });
        break;
      case "persist":
        this.flushMove();
        this.state.left = Math.round(this.state.left);
        this.state.bottom = Math.round(this.state.bottom);
        this.layout();
        this.persist();
        break;
      case "setShrunk":
        this.setShrunk(data.shrunk);
        break;
    }
  };
}
