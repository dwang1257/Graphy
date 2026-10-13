import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { JSX } from "preact";
import type { TraceFrame } from "../core/trace.js";
import { animateGraphMorph, createMorphGeneration } from "./graphMorph.js";
import { memo } from "./memo.js";
import { paintSvg, tagPaintRoles, type SvgPaint } from "./svgPaint.js";
import { applyTraceOverlay, clearTraceOverlay, refreshTraceTones } from "./traceOverlay.js";
import { tidySvg, XLINK_NS } from "./svgTidy.js";
import { pointerDragHandler } from "./usePointerDrag.js";
import { normalizeWheelDelta, zoomAtPoint, type View } from "./zoom.js";
import "./trace.css";

export const GESTURE_IDLE_MS = 150;
export const GESTURE_CLASS = "is-gesturing";

interface Props {
  svg: string;
  fitKey: string;
  paint: SvgPaint;
  traceFrame?: TraceFrame | null;
  morphFromSvg?: string | null;
  label?: string;
}

function prepareSvg(svg: string): Element | null {
  const document = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (document.querySelector("parsererror")) return null;

  for (const script of document.querySelectorAll("script")) script.remove();
  for (const element of document.querySelectorAll("*")) {
    for (const attribute of [...element.attributes]) {
      if (attribute.name.toLowerCase().startsWith("on")) {
        element.removeAttribute(attribute.name);
      }
    }
    tagPaintRoles(element);
  }

  for (const anchor of document.querySelectorAll("a")) {
    const href =
      anchor.getAttribute("href") ||
      anchor.getAttribute("xlink:href") ||
      anchor.getAttributeNS(XLINK_NS, "href");
    if (href && href.startsWith("graphy://")) {
      anchor.setAttribute("data-graphy-href", href);
      anchor.removeAttribute("href");
      anchor.removeAttribute("xlink:href");
      anchor.removeAttributeNS(XLINK_NS, "href");
    }
  }

  tidySvg(document.documentElement);
  return document.documentElement;
}

function overlay(root: Element, frame: TraceFrame | null, paint: SvgPaint): void {
  if (frame) applyTraceOverlay(root, frame);
  else clearTraceOverlay(root);
  paintSvg(root, paint);
  refreshTraceTones(root);
}

interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

function contentBounds(graph: SVGSVGElement): Bounds | null {
  let box: DOMRect | null = null;
  try {
    box = graph.getBBox();
  } catch {
    box = null;
  }
  const width = graph.width.baseVal.value || box?.width || 0;
  const height = graph.height.baseVal.value || box?.height || 0;
  if (!width || !height) return null;
  if (!box?.width || !box.height) return { left: 0, top: 0, width, height };
  const viewBox = graph.viewBox?.baseVal;
  const sx = viewBox?.width ? width / viewBox.width : 1;
  const sy = viewBox?.height ? height / viewBox.height : 1;
  const left = Math.min(0, (box.x - (viewBox?.x ?? 0)) * sx);
  const top = Math.min(0, (box.y - (viewBox?.y ?? 0)) * sy);
  const right = Math.max(width, (box.x + box.width - (viewBox?.x ?? 0)) * sx);
  const bottom = Math.max(height, (box.y + box.height - (viewBox?.y ?? 0)) * sy);
  return { left, top, width: right - left, height: bottom - top };
}

function viewTransform({ x, y, scale }: View): string {
  return `translate(${x}px, ${y}px) scale(${scale})`;
}

function GraphViewImpl({ svg, fitKey, paint, traceFrame = null, morphFromSvg = null, label = "Graph" }: Props): JSX.Element {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, scale: 1 });
  const paintFrame = useRef<number | null>(null);
  const resizeFrame = useRef<number | null>(null);
  const gestureTimer = useRef<number | undefined>(undefined);
  const userMoved = useRef(false);
  const morphGeneration = useRef(createMorphGeneration());
  const latestPaint = useRef(paint);
  latestPaint.current = paint;

  const prepared = useMemo(() => prepareSvg(svg), [svg]);
  const fromRoot = useMemo(
    () => (morphFromSvg ? prepareSvg(morphFromSvg) : null),
    [morphFromSvg],
  );

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    if (!prepared) {
      el.replaceChildren();
      return;
    }
    el.replaceChildren(el.ownerDocument.adoptNode(prepared));
  }, [prepared]);

  const liveSvg = (): Element | null => viewport.current?.querySelector("svg") ?? null;

  const paintView = (): void => {
    if (viewport.current) viewport.current.style.transform = viewTransform(view.current);
  };

  const setView = (next: View, deferPaint = false): void => {
    view.current = next;
    if (!deferPaint) {
      paintView();
      return;
    }
    if (paintFrame.current !== null) return;
    paintFrame.current = requestAnimationFrame(() => {
      paintFrame.current = null;
      paintView();
    });
  };

  const markGesture = (): void => {
    userMoved.current = true;
    const el = viewport.current;
    if (!el) return;
    el.classList.add(GESTURE_CLASS);
    window.clearTimeout(gestureTimer.current);
    gestureTimer.current = window.setTimeout(() => el.classList.remove(GESTURE_CLASS), GESTURE_IDLE_MS);
  };

  const measure = (): { bounds: Bounds; width: number; top: number; height: number } | null => {
    const el = stage.current;
    const graph = viewport.current?.firstElementChild as SVGSVGElement | null;
    if (!el || !graph) return null;
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const top = parseFloat(style.paddingTop) || 0;
    const height = box.height - top - (parseFloat(style.paddingBottom) || 0);
    if (box.width <= 24 || height <= 24) return null;
    const bounds = contentBounds(graph);
    return bounds && { bounds, width: box.width, top, height };
  };

  const fit = (maxScale = 1.6): void => {
    userMoved.current = false;
    const area = measure();
    if (!area) return;
    const { bounds, width, top, height } = area;
    const scale = Math.min((width - 24) / bounds.width, (height - 24) / bounds.height, maxScale);
    setView({
      scale,
      x: (width - bounds.width * scale) / 2 - bounds.left * scale,
      y: top + (height - bounds.height * scale) / 2 - bounds.top * scale,
    });
  };

  const overflows = (): boolean => {
    const area = measure();
    if (!area) return false;
    const { bounds } = area;
    const { x, y, scale } = view.current;
    const left = x + bounds.left * scale;
    const top = y + bounds.top * scale;
    return (
      left < 0 ||
      top < area.top ||
      left + bounds.width * scale > area.width ||
      top + bounds.height * scale > area.top + area.height
    );
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  const fittedKey = useRef("");
  useLayoutEffect(() => {
    if (!prepared || fittedKey.current === fitKey) return;
    fittedKey.current = fitKey;
    fit();
  }, [fitKey, prepared]);

  const settleOverlay = (root: Element, frame: TraceFrame | null): void => {
    overlay(root, frame, latestPaint.current);
    if (!userMoved.current && overflows()) fit(view.current.scale);
    root.parentNode?.append(root);
  };

  useEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (userMoved.current || resizeFrame.current !== null) return;
      resizeFrame.current = requestAnimationFrame(() => {
        resizeFrame.current = null;
        if (!userMoved.current) fitRef.current();
      });
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (resizeFrame.current !== null) {
        cancelAnimationFrame(resizeFrame.current);
        resizeFrame.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const root = liveSvg();
    if (!root) return;
    paintSvg(root, paint);
    refreshTraceTones(root);
  }, [prepared, paint]);

  useLayoutEffect(() => {
    const generation = morphGeneration.current.next();
    const root = liveSvg();
    if (!root) return () => { morphGeneration.current.next(); };

    if (fromRoot) {
      const frame = traceFrame;
      paintSvg(fromRoot, latestPaint.current);
      const handle = animateGraphMorph({ fromRoot, toRoot: root });
      void handle.done.finally(() => {
        if (!morphGeneration.current.isCurrent(generation)) return;
        const live = liveSvg();
        if (live) settleOverlay(live, frame);
      });
      return () => {
        handle.cancel();
        morphGeneration.current.next();
      };
    }

    settleOverlay(root, traceFrame);
    return () => {
      morphGeneration.current.next();
    };
  }, [prepared, fromRoot, traceFrame]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      markGesture();
      const box = el.getBoundingClientRect();
      const px = event.clientX - box.left;
      const py = event.clientY - box.top;
      const delta = normalizeWheelDelta(event.deltaY, event.deltaMode, box.height);
      setView(zoomAtPoint(view.current, { x: px, y: py }, delta), true);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.clearTimeout(gestureTimer.current);
      if (paintFrame.current !== null) {
        cancelAnimationFrame(paintFrame.current);
        paintFrame.current = null;
      }
    };
  }, []);

  const onPointerDown = useMemo(() => pointerDragHandler<HTMLDivElement>({
    coords: "client",
    onStart: () => canvas.current?.classList.add("panning"),
    onMove: (dx, dy) => {
      markGesture();
      setView({ ...view.current, x: view.current.x + dx, y: view.current.y + dy }, true);
    },
    onEnd: () => canvas.current?.classList.remove("panning"),
  }), []);

  return (
    <div class="stage" ref={stage} role="img" aria-label={label}>
      <div class="canvas" ref={canvas} onPointerDown={onPointerDown}>
        <div class="viewport" ref={viewport} />
      </div>
    </div>
  );
}

export const GraphView = memo(GraphViewImpl);
