import type { ComponentChildren, JSX } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { CANVAS_PRESETS, EDGE_PRESETS, NODE_FILL_PRESETS, normalizeCssHex, type CanvasPreset } from "../settings/cssColor.js";
import { clearImage, forgetImage, pickImage } from "../settings/library.js";
import {
  DARK,
  LIGHT,
  THEME_COLORS,
  THEME_MODES,
  type EdgeStyle,
  type ImageSlot,
  type Layout,
  type NodeShape,
  type Palette,
  type Settings,
  type Theme,
  type ThemeMode,
} from "../settings/schema.js";
import { objectUrlFor } from "./blobUrl.js";
import { clamp01, hexToHsv, hsvToHex, type Hsv } from "./colorMath.js";
import { CloseIcon, ImageIcon, PlusIcon, UploadIcon } from "./icons.js";
import { memo } from "./memo.js";
import { STYLE_DRAWER_ID } from "./styleOptions.js";
import { ACCEPTED_IMAGE_TYPES, UPLOAD_ERROR, readImageDataUrl } from "./imageUpload.js";

export type SettingsUpdate = Settings | ((prev: Settings) => Settings);

type ChangeSettings = (update: SettingsUpdate) => void;

interface Props {
  settings: Settings;
  activePalette: Theme;
  onChange: ChangeSettings;
  onClose: () => void;
}

interface SegmentItem<T extends string> {
  value: T;
  label: string;
}

export const DRAWER_EXIT_MS = 120;

export const UNDO_MS = 8000;

const THEME_LABELS: Record<ThemeMode, string> = { auto: "Auto", light: "Light", dark: "Dark" };

const DEFAULT_PALETTES: Record<Theme, Palette> = { light: LIGHT, dark: DARK };

const THEME_ITEMS: ReadonlyArray<SegmentItem<ThemeMode>> = THEME_MODES.map((value) => ({
  value,
  label: THEME_LABELS[value],
}));

const SHAPE_ITEMS: ReadonlyArray<SegmentItem<NodeShape>> = [
  { value: "circle", label: "Circle" },
  { value: "square", label: "Square" },
  { value: "diamond", label: "Diamond" },
];

const LINE_ITEMS: ReadonlyArray<SegmentItem<EdgeStyle>> = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];

const LINE_DASH: Record<EdgeStyle, string | undefined> = {
  solid: undefined,
  dashed: "5 2",
  dotted: "1 4",
};

type FillKind = "image" | "color";

const FILL_ITEMS: ReadonlyArray<SegmentItem<FillKind>> = [
  { value: "image", label: "Image" },
  { value: "color", label: "Color" },
];

type UploadState = { status: "idle" } | { status: "loading" } | { status: "error"; message: string };

type Uploads = Record<ImageSlot, UploadState>;

type ReadImage = (slot: ImageSlot, file: File | undefined) => void;

const IDLE: UploadState = { status: "idle" };

const IDLE_UPLOADS: Uploads = { backgroundImage: IDLE, nodeBackgroundImage: IDLE };

const SLOT_NOUNS: Record<ImageSlot, string> = { backgroundImage: "background", nodeBackgroundImage: "node" };

const DROP_HINTS: Record<ImageSlot, string> = {
  backgroundImage: "Drop to set the background image",
  nodeBackgroundImage: "Drop to fill nodes with this image",
};

type DropImage = (slot: ImageSlot, file: File | undefined) => void;

interface DropZone {
  slot: ImageSlot;
  busy: boolean;
  onDrop: DropImage;
}

const PALETTE_KEYS = Object.keys(LIGHT) as Array<keyof Palette>;

function setLayout<K extends keyof Layout>(key: K, value: Layout[K]): (prev: Settings) => Settings {
  return (prev) => (prev.layout[key] === value ? prev : { ...prev, layout: { ...prev.layout, [key]: value } });
}

function setPalette<K extends keyof Palette>(mode: Theme, key: K, value: Palette[K]): (prev: Settings) => Settings {
  return (prev) => (prev[mode][key] === value ? prev : { ...prev, [mode]: { ...prev[mode], [key]: value } });
}

function samePalette(a: Palette, b: Palette): boolean {
  return PALETTE_KEYS.every((key) => a[key] === b[key]);
}

function isHexDraft(value: string): boolean {
  return /^#?[0-9a-f]{0,6}$/i.test(value.trim());
}

function carriesFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function SettingsDrawerView({ settings, activePalette, onChange, onClose }: Props): JSX.Element {
  const rootRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const closingRef = useRef(false);
  const restoreFocusRef = useRef(true);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [closing, setClosing] = useState(false);
  const [resets, setResets] = useState(0);
  const [uploads, setUploads] = useState<Uploads>(IDLE_UPLOADS);
  const [dragging, setDragging] = useState(false);
  const uploadsRef = useRef(uploads);
  uploadsRef.current = uploads;

  const dismiss = useCallback((restoreFocus: boolean) => {
    if (closingRef.current) return;
    closingRef.current = true;
    restoreFocusRef.current = restoreFocus;
    setClosing(true);
    exitTimer.current = setTimeout(() => onCloseRef.current(), DRAWER_EXIT_MS);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    const active = document.activeElement;
    const previous = active instanceof HTMLElement && active !== document.body ? active : null;
    root?.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      clearTimeout(exitTimer.current);
      const now = document.activeElement;
      const focusInside = now === null || now === document.body || (root?.contains(now) ?? false);
      if (!restoreFocusRef.current || !focusInside) return;
      const toggle = document.querySelector<HTMLElement>(`[aria-controls="${STYLE_DRAWER_ID}"]`);
      (previous?.isConnected ? previous : toggle)?.focus();
    };
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent): void => {
      const root = rootRef.current;
      const target = event.target;
      if (!root || !(target instanceof Node) || root.contains(target)) return;
      if (target instanceof Element && target.closest(".titlebar") && !target.closest(".suggest, .review")) return;
      dismiss(root.contains(document.activeElement));
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dismiss(true);
    };
    const onToggleClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest(`[aria-controls="${STYLE_DRAWER_ID}"]`)) return;
      event.preventDefault();
      event.stopPropagation();
      dismiss(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onToggleClick, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onToggleClick, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [dismiss]);

  const readImage = useCallback<ReadImage>((slot, file) => {
    if (!file || uploadsRef.current[slot].status === "loading") return;
    const setUpload = (state: UploadState): void => setUploads((prev) => ({ ...prev, [slot]: state }));
    setUpload({ status: "loading" });
    readImageDataUrl(file, slot).then(
      (url) => {
        setUpload(IDLE);
        onChange((prev) => pickImage(prev, activePalette, slot, url));
      },
      (cause: unknown) => setUpload({ status: "error", message: cause instanceof Error ? cause.message : UPLOAD_ERROR }),
    );
  }, [activePalette, onChange]);

  const dropImage = useCallback<DropImage>((slot, file) => {
    setDragging(false);
    readImage(slot, file);
  }, [readImage]);

  const onDragOver = (event: DragEvent): void => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    setDragging(true);
  };

  const layout = settings.layout;
  const palette = settings[activePalette];

  return (
    <aside
      ref={rootRef}
      id={STYLE_DRAWER_ID}
      class={closing ? "style-drawer is-closing" : "style-drawer"}
      role="dialog"
      aria-labelledby="graphy-style-title"
      onDragEnter={onDragOver}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        setDragging(false);
      }}
    >
      <header class="style-drawer-header">
        <h2 id="graphy-style-title">Style</h2>
        <ThemeToggle mode={settings.mode} onChange={onChange} />
        <button class="icon-btn" type="button" aria-label="Close style" title="Close" onClick={() => dismiss(true)}>
          <CloseIcon />
        </button>
      </header>

      <div class="style-drawer-body" key={`${activePalette}:${resets}`} style={specimenPaint(activePalette, palette)}>
        <BackgroundSection
          mode={activePalette}
          color={palette.background}
          image={palette.backgroundImage}
          library={settings.library.backgroundImage}
          upload={uploads.backgroundImage}
          dragging={dragging}
          onRead={readImage}
          onDrop={dropImage}
          onChange={onChange}
        />
        <NodesSection
          mode={activePalette}
          shape={layout.nodeShape}
          fill={palette.nodeFill}
          image={palette.nodeBackgroundImage}
          library={settings.library.nodeBackgroundImage}
          upload={uploads.nodeBackgroundImage}
          dragging={dragging}
          onRead={readImage}
          onDrop={dropImage}
          onChange={onChange}
        />
        <EdgesSection
          mode={activePalette}
          shape={layout.nodeShape}
          edgeStyle={layout.edgeStyle}
          color={palette.edgeColor}
          arrowheads={layout.showArrowheads}
          onChange={onChange}
        />
        <DisplaySection
          nullChildren={layout.showNullChildren}
          matrixIndices={layout.showMatrixIndices}
          listTerminal={layout.showListTerminal}
          onChange={onChange}
        />
      </div>

      <DrawerFooter mode={activePalette} palette={palette} onChange={onChange} onReset={() => setResets((n) => n + 1)} />
    </aside>
  );
}

export const SettingsDrawer = memo(SettingsDrawerView);

function Group(props: { title: string; drop?: DropZone | null; children: ComponentChildren }): JSX.Element {
  return (
    <section class="style-group" aria-label={props.title}>
      <h3 class="style-group-title">{props.title}</h3>
      {props.children}
      {props.drop ? <DropTarget title={props.title} {...props.drop} /> : null}
    </section>
  );
}

function Row(props: { label: string; htmlFor?: string; children: ComponentChildren }): JSX.Element {
  return (
    <div class="style-row">
      {props.htmlFor ? (
        <label class="style-row-label" for={props.htmlFor}>{props.label}</label>
      ) : (
        <span class="style-row-label">{props.label}</span>
      )}
      <div class="style-row-control">{props.children}</div>
    </div>
  );
}

function specimenPaint(theme: Theme, palette: Palette): JSX.CSSProperties {
  return {
    "--specimen-canvas": palette.background,
    "--specimen-fill": palette.nodeFill,
    "--specimen-stroke": THEME_COLORS[theme].nodeStroke,
    "--specimen-edge": palette.edgeColor,
  } as JSX.CSSProperties;
}

const ThemeToggle = memo(function ThemeToggle(props: { mode: ThemeMode; onChange: ChangeSettings }): JSX.Element {
  const { onChange } = props;
  return (
    <Segmented
      label="Theme"
      items={THEME_ITEMS}
      value={props.mode}
      initialFocus
      onSelect={(mode) => onChange((prev) => (prev.mode === mode ? prev : { ...prev, mode }))}
    />
  );
});

const NodesSection = memo(function NodesSection(props: {
  mode: Theme;
  shape: NodeShape;
  fill: string;
  image: string | null;
  library: readonly string[];
  upload: UploadState;
  dragging: boolean;
  onRead: ReadImage;
  onDrop: DropImage;
  onChange: ChangeSettings;
}): JSX.Element {
  const { mode, onChange } = props;
  const pickFill = useCallback((hex: string) => onChange(setPalette(mode, "nodeFill", hex)), [mode, onChange]);
  const drop = props.dragging
    ? { slot: "nodeBackgroundImage" as const, busy: props.upload.status === "loading", onDrop: props.onDrop }
    : null;
  return (
    <Group title="Nodes" drop={drop}>
      <Specimens
        label="Node shape"
        items={SHAPE_ITEMS}
        value={props.shape}
        draw={(shape) => <ShapeGlyph shape={shape} x={20} y={14} r={9} />}
        onSelect={(shape) => onChange(setLayout("nodeShape", shape))}
      />
      <FillPicker
        id="graphy-style-node-image"
        mode={mode}
        slot="nodeBackgroundImage"
        image={props.image}
        library={props.library}
        shape={props.shape}
        upload={props.upload}
        onRead={props.onRead}
        onChange={onChange}
      >
        <ColorPicker
          id="graphy-style-node-fill"
          name="Node color"
          value={props.fill}
          fallback={DEFAULT_PALETTES[mode].nodeFill}
          presets={NODE_FILL_PRESETS}
          onPick={pickFill}
        />
      </FillPicker>
    </Group>
  );
});

const EdgesSection = memo(function EdgesSection(props: {
  mode: Theme;
  shape: NodeShape;
  edgeStyle: EdgeStyle;
  color: string;
  arrowheads: boolean;
  onChange: ChangeSettings;
}): JSX.Element {
  const { mode, onChange } = props;
  const pickColor = useCallback((hex: string) => onChange(setPalette(mode, "edgeColor", hex)), [mode, onChange]);
  return (
    <Group title="Edges">
      <Specimens
        label="Edge line"
        items={LINE_ITEMS}
        value={props.edgeStyle}
        draw={(edgeStyle) => <LineGlyph shape={props.shape} edgeStyle={edgeStyle} arrowhead={props.arrowheads} />}
        onSelect={(edgeStyle) => onChange(setLayout("edgeStyle", edgeStyle))}
      />
      <ColorPicker
        id="graphy-style-edge-color"
        heading="Color"
        name="Edge color"
        value={props.color}
        fallback={DEFAULT_PALETTES[mode].edgeColor}
        presets={EDGE_PRESETS}
        onPick={pickColor}
      />
      <SwitchRow
        id="graphy-style-arrowheads"
        label="Arrowheads"
        checked={props.arrowheads}
        onToggle={(checked) => onChange(setLayout("showArrowheads", checked))}
      />
    </Group>
  );
});

const BackgroundSection = memo(function BackgroundSection(props: {
  mode: Theme;
  color: string;
  image: string | null;
  library: readonly string[];
  upload: UploadState;
  dragging: boolean;
  onRead: ReadImage;
  onDrop: DropImage;
  onChange: ChangeSettings;
}): JSX.Element {
  const { mode, onChange } = props;
  const pickColor = useCallback((hex: string) => onChange(setPalette(mode, "background", hex)), [mode, onChange]);
  const drop = props.dragging
    ? { slot: "backgroundImage" as const, busy: props.upload.status === "loading", onDrop: props.onDrop }
    : null;
  return (
    <Group title="Background" drop={drop}>
      <FillPicker
        id="graphy-style-background-image"
        mode={mode}
        slot="backgroundImage"
        image={props.image}
        library={props.library}
        upload={props.upload}
        onRead={props.onRead}
        onChange={onChange}
      >
        <ColorPicker
          id="graphy-style-background-color"
          name="Background color"
          value={props.color}
          fallback={DEFAULT_PALETTES[mode].background}
          presets={CANVAS_PRESETS}
          onPick={pickColor}
        />
      </FillPicker>
    </Group>
  );
});

const DisplaySection = memo(function DisplaySection(props: {
  nullChildren: boolean;
  matrixIndices: boolean;
  listTerminal: boolean;
  onChange: ChangeSettings;
}): JSX.Element {
  const { onChange } = props;
  return (
    <Group title="Display">
      <SwitchRow
        id="graphy-style-null-children"
        label="Null children"
        checked={props.nullChildren}
        onToggle={(checked) => onChange(setLayout("showNullChildren", checked))}
      />
      <SwitchRow
        id="graphy-style-matrix-indices"
        label="Grid indices"
        checked={props.matrixIndices}
        onToggle={(checked) => onChange(setLayout("showMatrixIndices", checked))}
      />
      <SwitchRow
        id="graphy-style-list-terminal"
        label="List end marker"
        checked={props.listTerminal}
        onToggle={(checked) => onChange(setLayout("showListTerminal", checked))}
      />
    </Group>
  );
});

const DrawerFooter = memo(function DrawerFooter(props: {
  mode: Theme;
  palette: Palette;
  onChange: ChangeSettings;
  onReset: () => void;
}): JSX.Element {
  const { mode, palette, onChange, onReset } = props;
  const [undo, setUndo] = useState<{ mode: Theme; palette: Palette } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const defaults = DEFAULT_PALETTES[mode];
  const atDefaults = samePalette(palette, defaults);
  const pending = undo !== null && undo.mode === mode && atDefaults ? undo : null;
  const theme = THEME_LABELS[mode];

  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const onClick = (): void => {
    if (!pending && atDefaults) return;
    clearTimeout(undoTimer.current);
    if (pending) {
      setUndo(null);
      onChange((prev) => ({ ...prev, [pending.mode]: pending.palette }));
      onReset();
      return;
    }
    setUndo({ mode, palette });
    undoTimer.current = setTimeout(() => setUndo(null), UNDO_MS);
    onChange((prev) => ({ ...prev, [mode]: defaults }));
    onReset();
  };

  return (
    <footer class="style-drawer-footer">
      <button
        type="button"
        class="text-btn"
        aria-disabled={!pending && atDefaults}
        title={!pending && atDefaults ? `${theme} theme already uses the default colors` : undefined}
        onClick={onClick}
      >
        {pending ? "Undo reset" : `Reset ${theme} theme`}
      </button>
      <span class="style-drawer-status" role="status">
        {pending ? `${theme} colors restored to defaults.` : ""}
      </span>
    </footer>
  );
});

function Segmented<T extends string>(props: {
  label: string;
  items: ReadonlyArray<SegmentItem<T>>;
  value: T;
  initialFocus?: boolean;
  onSelect: (value: T) => void;
}): JSX.Element {
  return (
    <div class="segmented" role="group" aria-label={props.label}>
      {props.items.map((item) => {
        const pressed = item.value === props.value;
        return (
          <button
            key={item.value}
            type="button"
            class="segment"
            aria-pressed={pressed}
            data-initial-focus={props.initialFocus && pressed ? "" : undefined}
            onClick={() => props.onSelect(item.value)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function Specimens<T extends string>(props: {
  label: string;
  items: ReadonlyArray<SegmentItem<T>>;
  value: T;
  draw: (value: T) => JSX.Element;
  onSelect: (value: T) => void;
}): JSX.Element {
  return (
    <div class="specimens" role="group" aria-label={props.label}>
      {props.items.map((item) => (
        <button
          key={item.value}
          type="button"
          class="specimen"
          aria-pressed={item.value === props.value}
          onClick={() => props.onSelect(item.value)}
        >
          <span class="specimen-canvas">
            <svg class="specimen-glyph" viewBox="0 0 40 28" aria-hidden="true">
              {props.draw(item.value)}
            </svg>
          </span>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function ShapeGlyph(props: { shape: NodeShape; x: number; y: number; r: number }): JSX.Element {
  const { x, y, r } = props;
  if (props.shape === "circle") return <circle class="glyph-node" cx={x} cy={y} r={r} />;
  if (props.shape === "square") {
    const side = r * 1.8;
    return <rect class="glyph-node" x={x - side / 2} y={y - side / 2} width={side} height={side} />;
  }
  const d = r * 1.25;
  return <path class="glyph-node" d={`M${x} ${y - d}L${x + d} ${y}L${x} ${y + d}L${x - d} ${y}Z`} />;
}

function LineGlyph(props: { shape: NodeShape; edgeStyle: EdgeStyle; arrowhead: boolean }): JSX.Element {
  const end = props.arrowhead ? 26.5 : 31;
  return (
    <>
      <path class="glyph-edge" d={`M9 14H${end}`} stroke-dasharray={LINE_DASH[props.edgeStyle]} />
      {props.arrowhead ? <path class="glyph-arrow" d="M26 11L31 14L26 17Z" /> : null}
      <ShapeGlyph shape={props.shape} x={5} y={14} r={3.5} />
      <ShapeGlyph shape={props.shape} x={35} y={14} r={3.5} />
    </>
  );
}

function SwitchRow(props: { id: string; label: string; checked: boolean; onToggle: (checked: boolean) => void }): JSX.Element {
  return (
    <Row label={props.label} htmlFor={props.id}>
      <button
        id={props.id}
        type="button"
        role="switch"
        class="switch"
        aria-checked={props.checked}
        onClick={() => props.onToggle(!props.checked)}
      >
        <span class="switch-thumb" aria-hidden="true" />
      </button>
    </Row>
  );
}

function ColorPicker(props: {
  id: string;
  name: string;
  heading?: string;
  value: string;
  fallback: string;
  presets: readonly CanvasPreset[];
  onPick: (hex: string) => void;
}): JSX.Element {
  const hex = normalizeCssHex(props.value) ?? props.fallback;
  const custom = !props.presets.some((preset) => preset.hex === hex);
  const [open, setOpen] = useState(false);
  const panelId = `${props.id}-custom`;
  return (
    <div class="color-picker">
      {props.heading ? <span class="style-row-label">{props.heading}</span> : null}
      <div class="color-chips" role="group" aria-label={`${props.name} presets`}>
        {props.presets.map((preset) => (
          <button
            key={preset.hex}
            type="button"
            class="color-chip"
            style={{ "--swatch": preset.hex } as JSX.CSSProperties}
            aria-label={preset.label}
            aria-pressed={hex === preset.hex}
            title={preset.label}
            onClick={() => props.onPick(preset.hex)}
          />
        ))}
        <button
          type="button"
          class="color-chip color-chip-custom"
          style={{ "--swatch": hex } as JSX.CSSProperties}
          data-active={custom ? "" : undefined}
          aria-label={custom ? `Custom color ${hex}` : "Custom color"}
          aria-expanded={open}
          aria-controls={panelId}
          title="Pick any color"
          onClick={() => setOpen((value) => !value)}
        >
          {custom ? null : <PlusIcon />}
        </button>
      </div>
      {open ? <CustomColor id={props.id} panelId={panelId} name={props.name} hex={hex} onPick={props.onPick} /> : null}
    </div>
  );
}

const AREA_STEP = 0.01;
const AREA_LEAP = 0.1;

function CustomColor(props: { id: string; panelId: string; name: string; hex: string; onPick: (hex: string) => void }): JSX.Element {
  const { hex, onPick, name } = props;
  const [state, setState] = useState<{ base: string; hsv: Hsv }>(() => ({ base: hex, hsv: hexToHsv(hex) }));
  const hsv = state.base === hex ? state.hsv : hexToHsv(hex, state.hsv.h);
  const area = useRef<HTMLDivElement>(null);

  const apply = (next: Hsv): void => {
    const out = hsvToHex(next);
    setState({ base: out, hsv: next });
    if (out !== hex) onPick(out);
  };

  const fromPointer = (event: PointerEvent): void => {
    const box = area.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return;
    apply({ h: hsv.h, s: clamp01((event.clientX - box.left) / box.width), v: 1 - clamp01((event.clientY - box.top) / box.height) });
  };

  const saturation = Math.round(hsv.s * 100);
  const brightness = Math.round(hsv.v * 100);

  return (
    <div class="color-custom" id={props.panelId}>
      <div
        ref={area}
        class="color-area"
        style={{ "--hue": `hsl(${Math.round(hsv.h)} 100% 50%)` } as JSX.CSSProperties}
        role="slider"
        tabIndex={0}
        aria-label={`${name} saturation and brightness`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation}
        aria-valuetext={`Saturation ${saturation}%, brightness ${brightness}%`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          fromPointer(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) fromPointer(event);
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? AREA_LEAP : AREA_STEP;
          const moves: Record<string, Partial<Hsv>> = {
            ArrowLeft: { s: clamp01(hsv.s - step) },
            ArrowRight: { s: clamp01(hsv.s + step) },
            ArrowUp: { v: clamp01(hsv.v + step) },
            ArrowDown: { v: clamp01(hsv.v - step) },
          };
          const move = moves[event.key];
          if (!move) return;
          event.preventDefault();
          apply({ ...hsv, ...move });
        }}
      >
        <span
          class="color-area-thumb"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, "--swatch": hex } as JSX.CSSProperties}
        />
      </div>
      <input
        type="range"
        class="color-hue"
        min={0}
        max={359}
        step={1}
        value={Math.round(hsv.h)}
        aria-label={`${name} hue`}
        onInput={(event) => apply({ ...hsv, h: Number(event.currentTarget.value) })}
      />
      <HexColorField id={props.id} label={name} hex={hex} onPick={onPick} />
    </div>
  );
}

function HexColorField(props: { id: string; label: string; hex: string; onPick: (hex: string) => void }): JSX.Element {
  const { hex, onPick } = props;
  const [state, setState] = useState<{ text: string; base: string; rejected: boolean } | null>(null);
  const draft = state?.base === hex ? state : null;
  const invalid = draft !== null && (draft.rejected || !isHexDraft(draft.text));

  const pick = (raw: string): void => {
    const next = normalizeCssHex(raw);
    if (next && next !== hex) onPick(next);
  };

  const commit = (): void => {
    if (draft === null) return;
    if (draft.text.trim() !== "" && normalizeCssHex(draft.text) === null) {
      setState({ ...draft, rejected: true });
      return;
    }
    pick(draft.text);
    setState(null);
  };

  return (
    <div class="color-field">
      <span class="color-swatch" style={{ "--swatch": hex } as JSX.CSSProperties} aria-hidden="true" />
      <input
        id={props.id}
        type="text"
        class="color-hex"
        aria-label={`${props.label} hex`}
        value={draft?.text ?? hex}
        spellcheck={false}
        autocomplete="off"
        autocapitalize="off"
        aria-invalid={invalid}
        title={invalid ? "Use a hex color like #7031a6 or #abc" : undefined}
        onInput={(event) => {
          const raw = event.currentTarget.value;
          setState({ text: raw, base: hex, rejected: false });
          if (/^#?[0-9a-f]{6}$/i.test(raw.trim())) pick(raw);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape" && draft !== null) {
            event.preventDefault();
            setState(null);
          }
        }}
      />
      {invalid ? <span class="color-field-flag" aria-hidden="true">!</span> : null}
    </div>
  );
}

function FillPicker(props: {
  id: string;
  mode: Theme;
  slot: ImageSlot;
  image: string | null;
  library: readonly string[];
  shape?: NodeShape;
  upload: UploadState;
  onRead: ReadImage;
  onChange: ChangeSettings;
  children: ComponentChildren;
}): JSX.Element {
  const { mode, slot, image, library, onChange } = props;
  const [kind, setKind] = useState<FillKind>(image || library.length === 0 ? "image" : "color");
  const shown: FillKind = image ? "image" : kind;
  const noun = SLOT_NOUNS[slot];

  useEffect(() => {
    if (image) setKind("image");
  }, [image]);

  const choose = (next: FillKind): void => {
    setKind(next);
    if (next === "color") {
      if (image) onChange((prev) => clearImage(prev, mode, slot));
      return;
    }
    const recent = library[0];
    if (!image && recent) onChange((prev) => pickImage(prev, mode, slot, recent));
  };

  return (
    <div class="fill-picker">
      <Segmented label={`${capitalize(noun)} fill`} items={FILL_ITEMS} value={shown} onSelect={choose} />
      {shown === "image" ? (
        <ImageTiles
          id={props.id}
          slot={slot}
          image={image}
          library={library}
          shape={props.shape}
          upload={props.upload}
          onRead={props.onRead}
          onPick={(url) => onChange((prev) => pickImage(prev, mode, slot, url))}
          onForget={(url) => onChange((prev) => forgetImage(prev, slot, url))}
        />
      ) : (
        props.children
      )}
    </div>
  );
}

function ImageTiles(props: {
  id: string;
  slot: ImageSlot;
  image: string | null;
  library: readonly string[];
  shape?: NodeShape;
  upload: UploadState;
  onRead: ReadImage;
  onPick: (url: string) => void;
  onForget: (url: string) => void;
}): JSX.Element {
  const { id, slot, upload } = props;
  const noun = SLOT_NOUNS[slot];
  const loading = upload.status === "loading";
  const failed = upload.status === "error";
  const errorId = `${id}-error`;
  const input = (
    <input
      id={id}
      type="file"
      class="file-input"
      accept={ACCEPTED_IMAGE_TYPES.join(",")}
      disabled={loading}
      aria-label={`Choose ${noun} image`}
      aria-invalid={failed}
      aria-describedby={failed ? errorId : undefined}
      onChange={(event) => {
        const field = event.currentTarget;
        const file = field.files?.[0];
        field.value = "";
        props.onRead(slot, file);
      }}
    />
  );

  return (
    <>
      {props.library.length === 0 ? (
        <label class="image-drop" aria-busy={loading}>
          {loading ? <span class="spinner" aria-hidden="true" /> : <UploadIcon />}
          <span class="image-drop-text">
            <span class="image-drop-title">{loading ? "Reading image…" : "Drop an image here"}</span>
            <span class="image-drop-hint">or click to choose a file</span>
          </span>
          {input}
        </label>
      ) : (
        <div class="image-tiles" role="group" aria-label={`Recent ${noun} images`} data-subject={noun} data-shape={props.shape}>
          {props.library.map((url, index) => {
            const name = `${capitalize(noun)} image ${index + 1}`;
            return (
              <div class="image-tile" key={url}>
                <button
                  type="button"
                  class="image-tile-pick"
                  aria-pressed={url === props.image}
                  aria-label={name}
                  onClick={() => props.onPick(url)}
                >
                  <span class="image-tile-canvas">
                    <img class="image-tile-img" src={objectUrlFor(url)} alt="" draggable={false} />
                  </span>
                </button>
                <button
                  type="button"
                  class="image-tile-remove"
                  aria-label={`Remove ${noun} image ${index + 1}`}
                  title="Remove image"
                  onClick={() => props.onForget(url)}
                >
                  <CloseIcon />
                </button>
              </div>
            );
          })}
          <label class="image-tile-add" title="Choose or drop an image" aria-busy={loading}>
            <span class="image-tile-canvas">{loading ? <span class="spinner" aria-hidden="true" /> : <PlusIcon />}</span>
            {input}
          </label>
        </div>
      )}
      <span class="sr-only" role="status">{loading ? `Reading ${noun} image…` : ""}</span>
      {failed ? (
        <p id={errorId} class="field-error" role="alert">{upload.message}</p>
      ) : null}
    </>
  );
}

function DropTarget(props: DropZone & { title: string }): JSX.Element {
  const { slot, busy } = props;
  const [over, setOver] = useState(false);
  const accept = (event: DragEvent): void => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) event.dataTransfer.dropEffect = busy ? "none" : "copy";
    setOver(true);
  };
  return (
    <div
      class="drop-target"
      data-over={over ? "" : undefined}
      data-busy={busy ? "" : undefined}
      onDragEnter={accept}
      onDragOver={accept}
      onDragLeave={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setOver(false);
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        props.onDrop(slot, busy ? undefined : event.dataTransfer?.files[0]);
      }}
    >
      <ImageIcon />
      <span class="drop-target-title">{props.title}</span>
      <span class="drop-target-hint">{busy ? "Still reading the last image…" : DROP_HINTS[slot]}</span>
    </div>
  );
}
