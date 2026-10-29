import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { emitDot } from "../core/dot/emit.js";
import { frameView, planLayouts, unionModel, type LayoutPlan, type UnionModel } from "../core/layoutPlan.js";
import { initialTopology, type SceneOptions } from "../core/scene.js";
import type { Trace, TraceFrame } from "../core/trace.js";
import type { Pane } from "../core/types.js";
import type { Layout } from "../settings/schema.js";
import { parseDrawing, type Drawing } from "./drawing.js";
import { layout as layoutDot, SUPERSEDED_MESSAGE } from "./graphviz.js";
import type { SceneVisibility } from "./traceOverlay.js";

export const MAX_CACHED_DRAWINGS = 64;
export const PREFETCH_AHEAD = 8;
export const MAX_KEPT_BASES = 8;

export interface SceneLayoutOptions {
  panes: readonly Pane[];
  trace: Trace;
  frameIndex: number;
  layout: Layout;
  enabled: boolean;
}

export interface SceneLayout {
  drawing: Drawing | null;
  visibility: SceneVisibility | null;
  frame: TraceFrame | null;
  error: string | null;
  dot: string;
  renderedDot: string;
  isReady: (index: number) => boolean;
}

type Entry = { drawing: Drawing } | { error: string };

export class DrawingCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly limit = MAX_CACHED_DRAWINGS) {}

  get size(): number {
    return this.entries.size;
  }

  get(dot: string): Entry | undefined {
    return this.entries.get(dot);
  }

  retain(keep: ReadonlySet<string>): void {
    for (const dot of this.entries.keys()) {
      if (!keep.has(dot)) this.entries.delete(dot);
    }
  }

  set(dot: string, entry: Entry): void {
    this.entries.delete(dot);
    this.entries.set(dot, entry);
    while (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

interface Jobs {
  plan: LayoutPlan;
  union(segment: number): UnionModel;
  dot(segment: number): string;
}

function createJobs(panes: readonly Pane[], plan: LayoutPlan, options: SceneOptions, layout: Layout): Jobs {
  const unions = new Map<number, UnionModel>();
  const dots = new Map<number, string>();
  const union = (segment: number): UnionModel => {
    let found = unions.get(segment);
    if (!found) {
      found = unionModel(panes, plan.segments[segment]!, options);
      unions.set(segment, found);
    }
    return found;
  };
  const dot = (segment: number): string => {
    let found = dots.get(segment);
    if (found === undefined) {
      try {
        found = emitDot(union(segment).model, { layout });
      } catch {
        found = "";
      }
      dots.set(segment, found);
    }
    return found;
  };
  return { plan, union, dot };
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

interface Shown {
  jobs: Jobs;
  segment: number;
  drawing: Drawing;
  frame: TraceFrame | null;
  current: boolean;
}

export function useSceneLayout(options: SceneLayoutOptions): SceneLayout {
  const { panes, trace, frameIndex, layout, enabled } = options;
  const { showListTerminal, showNullChildren } = layout;
  const sceneOptions = useMemo<SceneOptions>(
    () => ({ showTerminal: showListTerminal, showNullChildren }),
    [showListTerminal, showNullChildren],
  );
  const plan = useMemo(
    () => (enabled ? planLayouts(trace.frames.length > 0 ? trace.frames.map((frame) => frame.topology) : [initialTopology(panes)]) : null),
    [enabled, panes, trace],
  );
  const jobs = useMemo(
    () => (plan ? createJobs(panes, plan, sceneOptions, layout) : null),
    [plan, panes, sceneOptions, layout],
  );

  const cache = useRef(new DrawingCache()).current;
  const bases = useRef<string[]>([]);
  const [version, setVersion] = useState(0);
  const frames = trace.frames;
  const index = frames.length > 0 ? Math.max(0, Math.min(frameIndex, frames.length - 1)) : -1;
  const wanted = jobs ? jobs.plan.segmentAt[Math.max(0, index)] ?? 0 : 0;
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const kick = useRef(() => {});

  useEffect(() => {
    if (!jobs) return;
    const base = jobs.dot(0);
    if (base && base !== bases.current[0]) {
      cache.retain(new Set(bases.current));
      bases.current = [base, ...bases.current.filter((dot) => dot !== base)].slice(0, MAX_KEPT_BASES);
    }
    let cancelled = false;
    let running = false;
    const count = jobs.plan.segments.length;
    const pending = (segment: number): boolean => {
      const dot = jobs.dot(segment);
      return dot !== "" && cache.get(dot) === undefined;
    };
    const pick = (): number | undefined => {
      const from = wantedRef.current;
      if (pending(from)) return from;
      const [start, end] = count <= MAX_CACHED_DRAWINGS ? [0, count] : [from + 1, Math.min(count, from + 1 + PREFETCH_AHEAD)];
      for (let segment = start; segment < end; segment += 1) {
        if (pending(segment)) return segment;
      }
      return undefined;
    };
    const run = async (): Promise<void> => {
      running = true;
      try {
        for (let segment = pick(); segment !== undefined && !cancelled; segment = pick()) {
          const dot = jobs.dot(segment);
          try {
            const json = await layoutDot(dot, "json");
            cache.set(dot, { drawing: parseDrawing(json, jobs.union(segment).model) });
          } catch (cause) {
            const message = messageOf(cause);
            if (cancelled || message === SUPERSEDED_MESSAGE) return;
            cache.set(dot, { error: message });
          }
          if (!cancelled) setVersion((n) => n + 1);
        }
      } finally {
        running = false;
      }
    };
    kick.current = () => {
      if (!running && !cancelled) void run();
    };
    kick.current();
    return () => {
      cancelled = true;
    };
  }, [jobs]);

  useEffect(() => kick.current(), [wanted]);

  const entryAt = (segment: number): Entry | undefined => {
    const dot = jobs?.dot(segment) ?? "";
    return dot ? cache.get(dot) : undefined;
  };

  const last = useRef<Shown | null>(null);
  const entry = entryAt(wanted);
  let shown: Shown | null = null;
  if (jobs && entry && "drawing" in entry) shown = { jobs, segment: wanted, drawing: entry.drawing, frame: frames[index] ?? null, current: true };
  else if (jobs && !entry && last.current) shown = last.current.jobs === jobs ? last.current : { ...last.current, current: false };
  last.current = shown;

  const shownUnion = shown ? shown.jobs.union(shown.segment) : null;
  const topology = shown?.frame?.topology ?? null;
  const visibility = useMemo<SceneVisibility | null>(
    () => (shownUnion && topology ? { dynamic: shownUnion.dynamic, view: frameView(panes, shownUnion, topology, sceneOptions) } : null),
    [shownUnion, topology],
  );

  const dot = jobs ? jobs.dot(0) : "";
  const renderedDot = useRef("");
  const base = dot ? cache.get(dot) : undefined;
  if (base && "drawing" in base) renderedDot.current = dot;

  const isReady = useCallback(
    (at: number): boolean => {
      const segment = jobs?.plan.segmentAt[at];
      const found = segment === undefined ? undefined : entryAt(segment);
      return !!found && "drawing" in found;
    },
    [jobs, version],
  );

  return {
    drawing: shown?.drawing ?? null,
    visibility: shown?.frame ? visibility : null,
    frame: shown?.current ? shown.frame : null,
    error: entry && "error" in entry ? entry.error : null,
    dot,
    renderedDot: renderedDot.current,
    isReady,
  };
}
