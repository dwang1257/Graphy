import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";

import { clampCaseIndex } from "../core/cases.js";
import { traceTextForCase } from "../core/traceCases.js";
import { buildPanes } from "../core/build.js";
import { parseSignature, type Signature } from "../core/signature.js";
import { EMPTY_TRACE, buildTrace } from "../core/trace.js";
import { visibleNodeCount, type StructureKind } from "../core/types.js";
import { resolveTheme } from "../settings/schema.js";
import { loadOverrides, saveOverrides, withOverrideKind, type Override } from "../settings/storage.js";
import type { Snapshot } from "../shared/protocol.js";

import { objectUrlFor } from "./blobUrl.js";
import { EMPTY_CUSTOM_COPY, EMPTY_STAGE_COPY, isEmptyStage } from "./emptyStage.js";
import { GraphView } from "./GraphView.js";
import { graphLabel } from "./graphLabel.js";
import { SettingsDrawer } from "./SettingsDrawer.js";
import { CUSTOM_CASE, CaseTabs, caseTabId, type CaseSelection, type CaseTabActivation } from "./CaseTabs.js";
import { CustomInput } from "./CustomInput.js";
import { canAddField, customFields, customInput, customKinds } from "./customCase.js";
import { imageToneFromInk, paintTone, useImageInk } from "./imageInk.js";
import { Placeholder, announce, placeholderMessages, type PlaceholderProps } from "./Placeholder.js";
import { stageBackdropStyle, stageInkVars, useImageAspect } from "./stageBackground.js";
import { svgPaint } from "./svgPaint.js";
import { TitleBar } from "./TitleBar.js";
import { TracePlayback } from "./TracePlayback.js";
import { useCustomCase } from "./useCustomCase.js";
import { syncRootTheme, useHostChannel } from "./useHostChannel.js";
import { useSceneLayout } from "./useSceneLayout.js";
import { useSettingsStore } from "./useSettingsStore.js";

function signatureOf(snapshot: Snapshot): Signature | null {
  if (snapshot.params && snapshot.params.length > 0) return { method: "", params: snapshot.params };
  return parseSignature(snapshot.code, snapshot.lang);
}

export function App(): JSX.Element | null {
  const [showSettings, setShowSettings] = useState(false);
  const [activeCase, setActiveCase] = useState<CaseSelection>(0);
  const [customFocusRequest, setCustomFocusRequest] = useState(0);
  const [fitCount, setFitCount] = useState(0);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [traceIndex, setTraceIndex] = useState(0);
  const [tracePlaying, setTracePlaying] = useState(false);

  const lastSlug = useRef("");
  const customFieldRef = useRef<HTMLTextAreaElement>(null);
  const statusbarRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void loadOverrides().then(setOverrides);
  }, []);
  const { settings, settingsLoaded, updateSettings } = useSettingsStore();
  const host = useHostChannel(() => setActiveCase(0));
  const { snapshot, shrunk } = host;

  useEffect(() => {
    if (shrunk) setShowSettings(false);
  }, [shrunk]);

  const slug = snapshot?.slug ?? "";
  const cases = snapshot?.cases ?? [];
  const caseIndex = activeCase === CUSTOM_CASE ? null : clampCaseIndex(activeCase, cases.length);
  let tabSelection: CaseSelection | null = CUSTOM_CASE;
  if (caseIndex !== null) tabSelection = cases.length > 0 ? caseIndex : null;

  useEffect(() => {
    if (slug === lastSlug.current) return;
    lastSlug.current = slug;
    setActiveCase((prev) => (prev === CUSTOM_CASE && cases.length === 0 ? prev : 0));
  }, [slug]);

  useEffect(() => {
    if (customFocusRequest > 0) customFieldRef.current?.focus();
  }, [customFocusRequest]);

  const selectCase = useCallback((selection: CaseSelection, activation: CaseTabActivation) => {
    setActiveCase(selection);
    if (selection === CUSTOM_CASE && activation === "click") setCustomFocusRequest((n) => n + 1);
  }, []);

  const selectedKind = overrides[slug]?.kind;
  const setKind = useCallback((kind: StructureKind | undefined) => {
    setOverrides((prev) => {
      const all = withOverrideKind(prev, slug, kind);
      if (slug) void saveOverrides(all);
      return all;
    });
  }, [slug]);

  const paramsKey = snapshot?.params ? JSON.stringify(snapshot.params) : "";
  const signature = useMemo(
    () => (snapshot ? signatureOf(snapshot) : null),
    [snapshot?.code, snapshot?.lang, paramsKey],
  );
  const { customCase, onDraft, applyDraft } = useCustomCase(slug, signature);

  const caseInput = caseIndex === null ? customInput(customCase.applied) : cases[caseIndex] ?? "";
  const caseKinds = useMemo(
    () => (caseIndex === null ? customKinds(customCase.applied) : undefined),
    [caseIndex, customCase.applied],
  );

  const result = useMemo(
    () => buildPanes(caseInput, signature, {
      override: selectedKind,
      kinds: caseKinds,
      showIndices: settings.layout.showMatrixIndices,
    }),
    [caseInput, signature, selectedKind, caseKinds, settings.layout.showMatrixIndices],
  );
  const panes = result.panes;

  const fields = useMemo(
    () => (caseIndex === null ? customFields(customCase.draft, signature) : []),
    [caseIndex, customCase.draft, signature],
  );

  const theme = resolveTheme(settings.mode, host.pageTheme);
  const palette = settings[theme];
  const stageImageInk = useImageInk(palette.backgroundImage);
  const nodeImageInk = useImageInk(palette.nodeBackgroundImage);
  const nodeImageUrl = useMemo(
    () => (palette.nodeBackgroundImage ? objectUrlFor(palette.nodeBackgroundImage) : null),
    [palette.nodeBackgroundImage],
  );
  const { nodeFill, edgeColor } = palette;
  const stageTone = stageImageInk ? imageToneFromInk(stageImageInk) : paintTone(palette.background, theme);
  const paint = useMemo(
    () => svgPaint(theme, { nodeFill, edgeColor }, nodeImageUrl, nodeImageInk ?? undefined, stageTone),
    [theme, nodeFill, edgeColor, nodeImageUrl, nodeImageInk, stageTone],
  );

  const traceText = useMemo(
    () => (caseIndex === null ? "" : traceTextForCase(snapshot, caseIndex)),
    [snapshot?.stdout, snapshot?.stdoutByCase, caseIndex],
  );
  const trace = useMemo(
    () => (traceText ? buildTrace(traceText, panes) : EMPTY_TRACE),
    [traceText, panes],
  );

  const traceDeps = [traceText, caseIndex, caseInput, panes.map((pane) => pane.id).join()];
  const traceSource = useRef(traceDeps);
  const traceCurrent = traceDeps.every((dep, i) => dep === traceSource.current[i]);
  const frameIndex = traceCurrent ? traceIndex : 0;
  const playing = traceCurrent && tracePlaying;

  useEffect(() => {
    traceSource.current = traceDeps;
    setTraceIndex(0);
    setTracePlaying(false);
  }, traceDeps);

  const nodeCount = panes.reduce((total, pane) => total + visibleNodeCount(pane.model), 0);
  const emptyStage = isEmptyStage({
    caseInput,
    nodeCount,
    hasFailure: result.failures.length > 0,
    hasPane: panes.length > 0,
  });

  const scene = useSceneLayout({
    panes,
    trace,
    frameIndex,
    layout: settings.layout,
    enabled: settingsLoaded && (panes.length > 0 || trace.frames.length > 0) && !emptyStage,
  });

  const rendering = scene.dot !== "" && !scene.error;
  const placeholder: PlaceholderProps = {
    captureError: caseIndex === null ? undefined : snapshot?.captureError,
    emptyCopy: caseIndex === null ? EMPTY_CUSTOM_COPY : EMPTY_STAGE_COPY,
    error: scene.error,
    emptyStage,
    failures: result.failures.map((failure) => failure.reason),
  };
  const announcement = scene.drawing || rendering ? "" : announce(placeholder);
  const failuresShown = !scene.drawing && !rendering && !scene.error && placeholderMessages(placeholder).failures;

  const viewKey = `${slug}:${caseIndex ?? `custom-${customCase.revision}`}:${selectedKind ?? ""}:${panes.map((pane) => pane.id).join("")}:${caseInput}`;
  const renderedViewKey = useRef(viewKey);
  if (scene.renderedDot === scene.dot) renderedViewKey.current = viewKey;
  const fitKey = `${renderedViewKey.current}:${scene.renderedDot}:${fitCount}`;

  const fitGraph = useCallback(() => setFitCount((n) => n + 1), []);
  const toggleSettings = useCallback(() => {
    if (shrunk) host.setHostShrunk(false);
    setShowSettings((v) => shrunk || !v);
  }, [shrunk]);
  const closeDrawer = useCallback(() => setShowSettings(false), []);

  const stageImageAspect = useImageAspect(palette.backgroundImage);
  const backdropStyle = useMemo(
    () => stageBackdropStyle(palette.backgroundImage, stageImageAspect),
    [palette.backgroundImage, stageImageAspect],
  );
  const panelStyle = useMemo(
    () => ({
      "--stage-bg": palette.background,
      ...stageInkVars(palette.background, stageImageInk),
    }) as JSX.CSSProperties,
    [palette.background, stageImageInk],
  );

  useLayoutEffect(() => {
    const el = statusbarRef.current;
    const panel = el?.closest<HTMLElement>(".panel");
    if (!el || !panel || typeof ResizeObserver === "undefined") return;
    let height = -1;
    const sync = (): void => {
      const next = el.offsetHeight;
      if (next === height) return;
      height = next;
      panel.style.setProperty("--statusbar-height", `${next}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [settingsLoaded]);

  useLayoutEffect(() => {
    if (settingsLoaded) syncRootTheme(theme);
  }, [settingsLoaded, theme]);

  if (!settingsLoaded) return null;

  return (
    <div
      class={`panel${theme === "dark" ? " dark" : ""}${shrunk ? " is-shrunk" : ""}`}
      style={panelStyle}
    >
      <TitleBar
        slug={slug}
        showSettings={showSettings}
        selectedKind={selectedKind}
        detectedKinds={result.detected}
        onKindChange={setKind}
        onFit={fitGraph}
        onToggleSettings={toggleSettings}
        onClose={host.closePanel}
        shrunk={shrunk}
        onToggleShrunk={host.toggleShrunk}
        onDrag={host.movePanel}
        onDragEnd={host.persistPanel}
      />

      <div class="stage-wrap">
        {showSettings && (
          <SettingsDrawer
            settings={settings}
            activePalette={theme}
            onChange={updateSettings}
            onClose={closeDrawer}
          />
        )}
        <div
          class="stage-area"
          id="graphy-case-panel"
          role={tabSelection === null ? undefined : "tabpanel"}
          aria-labelledby={tabSelection === null ? undefined : caseTabId(tabSelection)}
        >
          {backdropStyle && (
            <div class="stage-backdrop" style={backdropStyle} aria-hidden="true">
              <div class="stage-backdrop-fill" />
              <div class="stage-backdrop-image" />
            </div>
          )}
          {scene.drawing ? (
            <GraphView
              drawing={scene.drawing}
              fitKey={fitKey}
              paint={paint}
              visibility={scene.visibility}
              traceFrame={scene.frame}
              label={graphLabel(panes)}
            />
          ) : (
            <>
              <div class="stage" />
              {!rendering && <Placeholder {...placeholder} />}
            </>
          )}
          <p class="sr-only" role="status" aria-live="polite">{announcement}</p>
        </div>
      </div>

      <div class="statusbar" ref={statusbarRef}>
        <CaseTabs count={cases.length} selection={tabSelection} onChange={selectCase} />
        {caseIndex === null && (
          <CustomInput
            fields={fields}
            canAddField={canAddField(customCase.draft, signature)}
            onDraft={onDraft}
            onApply={applyDraft}
            failures={failuresShown ? result.failures : undefined}
            inputRef={customFieldRef}
          />
        )}
        <TracePlayback
          frames={trace.frames}
          truncated={trace.truncated}
          index={frameIndex}
          isReady={scene.isReady}
          playing={playing}
          onIndexChange={setTraceIndex}
          onPlayingChange={setTracePlaying}
        />
      </div>
    </div>
  );
}
