import { useEffect, useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { JSX } from "preact";
import type { TraceFrame } from "../core/trace.js";
import type { Drawing } from "./drawing.js";
import { glide, type GlideHandle } from "./graphMorph.js";
import { memo } from "./memo.js";
import { SceneSvg } from "./SceneSvg.js";
import type { SvgPaint } from "./svgPaint.js";
import type { SceneVisibility } from "./traceOverlay.js";
import { pointerDragHandler } from "./usePointerDrag.js";
import { normalizeWheelDelta, zoomAtPoint, type View } from "./zoom.js";
import "./trace.css";

export const GESTURE_IDLE_MS = 150;
export const GESTURE_CLASS = "is-gesturing";

interface Props {
  drawing: Drawing;
  fitKey: string;
  paint: SvgPaint;
  visibility?: SceneVisibility | null;
  traceFrame?: TraceFrame | null;
  label?: string;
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

function GraphViewImpl({ drawing, fitKey, paint, visibility = null, traceFrame = null, label = "Graph" }: Props): JSX.Element {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, scale: 1 });
  const scaleChanged = useRef(true);
  const paintFrame = useRef<number | null>(null);
  const resizeFrame = useRef<number | null>(null);
  const gestureTimer = useRef<number | undefined>(undefined);
  const userMoved = useRef(false);
  const shownDrawing = useRef<{ drawing: Drawing; fitKey: string } | null>(null);
  const gliding = useRef<GlideHandle | null>(null);

  const liveSvg = (): Element | null => viewport.current?.querySelector("svg") ?? null;

  const paintView = (): void => {
    if (viewport.current) viewport.current.style.transform = viewTransform(view.current);
  };

  const setView = (next: View, deferPaint = false): void => {
    if (next.scale !== view.current.scale) scaleChanged.current = true;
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
    if (fittedKey.current !== fitKey) {
      fittedKey.current = fitKey;
      fit();
    } else if (!userMoved.current && overflows()) {
      fit(view.current.scale);
    }
    const root = liveSvg();
    if (!root || !scaleChanged.current) return;
    scaleChanged.current = false;
    root.parentNode?.append(root);
  }, [fitKey, drawing, visibility, traceFrame]);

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
    const previous = shownDrawing.current;
    shownDrawing.current = { drawing, fitKey };
    const root = liveSvg();
    if (!root || !previous || previous.drawing === drawing || previous.fitKey !== fitKey) return;
    gliding.current?.cancel();
    gliding.current = glide(root, previous.drawing, drawing);
  }, [drawing]);

  useEffect(() => () => gliding.current?.cancel(), []);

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
        <div class="viewport" ref={viewport}>
          <SceneSvg drawing={drawing} visibility={visibility} frame={traceFrame} paint={paint} />
        </div>
      </div>
    </div>
  );
}

export const GraphView = memo(GraphViewImpl);
