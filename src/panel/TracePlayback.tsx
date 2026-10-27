import { useEffect, useMemo, useRef } from "preact/hooks";
import type { JSX } from "preact";
import type { TraceFrame } from "../core/trace.js";
import { PauseIcon, PlayIcon, StepBackIcon, StepForwardIcon } from "./icons.js";
import { memo } from "./memo.js";

interface Props {
  frames: readonly TraceFrame[];
  truncated?: boolean;
  index: number;
  isReady?: (index: number) => boolean;
  playing: boolean;
  onIndexChange: (index: number) => void;
  onPlayingChange: (playing: boolean) => void;
}

const STEP_MS = 650;
const CELL = /^[a-y](\d+)\.(\d+)$/;

function cellPointerNames(frames: readonly TraceFrame[]): string[] {
  const names = new Set<string>();
  for (const frame of frames) {
    for (const [name, id] of Object.entries(frame.pointers)) {
      if (CELL.test(id)) names.add(name);
    }
  }
  return [...names];
}

function firstNote(frames: readonly TraceFrame[]): string | undefined {
  return frames.find((frame) => frame.note !== undefined)?.note;
}

type Shortcut = "toggle" | "back" | "forward";

function playbackShortcut(event: KeyboardEvent): Shortcut | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return null;
  const target = event.target instanceof window.Element ? event.target : null;
  const page = !target || target === target.ownerDocument.body || target === target.ownerDocument.documentElement;
  const scrub = target?.matches(".trace-scrub") ?? false;
  if (event.key === " ") return (page || scrub) && !event.repeat ? "toggle" : null;
  const bar = page || (!scrub && target?.closest(".trace-playback") != null);
  if (!bar) return null;
  if (event.key === "ArrowLeft") return "back";
  if (event.key === "ArrowRight") return "forward";
  return null;
}

function TraceWatch({ names, note, frame }: { names: readonly string[]; note: string | undefined; frame: TraceFrame }): JSX.Element {
  return (
    <div class="trace-watch" role="group" aria-label="Trace values">
      {note !== undefined && (
        <span class="trace-watch-item" data-state={frame.note === undefined ? "gone" : "note"}>
          <span class="trace-watch-name trace-watch-note">{frame.note ?? note}</span>
          <span class="trace-watch-value">{frame.note === undefined ? "–" : "beside nodes"}</span>
        </span>
      )}
      {names.map((name) => {
        const id = frame.pointers[name];
        const [, row, col] = (id && CELL.exec(id)) || [];
        const state = id === undefined ? "gone" : id === frame.current ? "current" : "pointer";
        return (
          <span key={name} class="trace-watch-item" data-state={state}>
            <span class="trace-watch-swatch" aria-hidden="true" />
            <span class="trace-watch-name" title={name}>{name}</span>
            <span class="trace-watch-value">{row === undefined ? "–" : `(${row}, ${col})`}</span>
          </span>
        );
      })}
    </div>
  );
}

function TracePlaybackView({
  frames,
  truncated = false,
  index,
  isReady = () => true,
  playing,
  onIndexChange,
  onPlayingChange,
}: Props): JSX.Element | null {
  const indexRef = useRef(index);
  indexRef.current = index;

  const nextReady = index + 1 >= frames.length || isReady(index + 1);
  useEffect(() => {
    if (!playing || frames.length === 0 || !nextReady) return;
    const timer = window.setTimeout(() => {
      const next = indexRef.current + 1;
      if (next >= frames.length) onPlayingChange(false);
      else onIndexChange(next);
    }, STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, index, nextReady, frames.length, onIndexChange, onPlayingChange]);

  const watched = useMemo(() => cellPointerNames(frames), [frames]);
  const note = useMemo(() => firstNote(frames), [frames]);

  const at = Math.min(index, frames.length - 1);
  const last = frames.length - 1;

  const togglePlaying = (): void => {
    if (!playing && at >= last) onIndexChange(0);
    onPlayingChange(!playing);
  };

  const step = (delta: number): void => {
    const next = Math.max(0, Math.min(last, Math.min(indexRef.current, last) + delta));
    indexRef.current = next;
    onPlayingChange(false);
    onIndexChange(next);
  };

  useEffect(() => {
    if (frames.length === 0) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const shortcut = playbackShortcut(event);
      if (!shortcut) return;
      event.preventDefault();
      if (shortcut === "toggle") togglePlaying();
      else step(shortcut === "back" ? -1 : 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [at, playing, frames.length, onIndexChange, onPlayingChange]);

  if (frames.length === 0) return null;

  const frame = frames[at]!;

  return (
    <>
      {(watched.length > 0 || note !== undefined) && <TraceWatch names={watched} note={note} frame={frame} />}
      <div class="trace-playback" role="group" aria-label="Execution trace">
        <button
          type="button"
          class="trace-btn"
          aria-label={playing ? "Pause" : "Play"}
          title={playing ? "Pause" : "Play"}
          onClick={togglePlaying}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </button>
        <button
          type="button"
          class="trace-btn"
          aria-label="Previous step"
          title="Previous step"
          aria-disabled={at <= 0}
          onClick={() => step(-1)}
        >
          <StepBackIcon />
        </button>
        <button
          type="button"
          class="trace-btn"
          aria-label="Next step"
          title="Next step"
          aria-disabled={at >= last}
          onClick={() => step(1)}
        >
          <StepForwardIcon />
        </button>
        <input
          class="trace-scrub"
          type="range"
          min={0}
          max={last}
          value={at}
          style={`--fill: ${last > 0 ? at / last : 0}`}
          aria-label="Trace step"
          aria-valuetext={`Step ${at + 1} of ${frames.length}`}
          onInput={(event) => {
            onPlayingChange(false);
            onIndexChange(Number(event.currentTarget.value));
          }}
        />
        <span class="trace-meta">
          {at + 1}/{frames.length}
        </span>
        {truncated && (
          <span class="trace-truncated" title="The run took too many steps, so only the start is shown.">
            Trace cut off at {frames.length} steps
          </span>
        )}
      </div>
    </>
  );
}

export const TracePlayback = memo(TracePlaybackView);
