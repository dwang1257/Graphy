import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { loadPanelState } from "../settings/storage.js";
import { THEME_MODES, enumValue, resolveTheme, type Theme, type ThemeMode } from "../settings/schema.js";
import { PANEL_CHANNEL, isToPanel, type FromPanel, type Snapshot } from "../shared/protocol.js";

import { detectParentOrigin, isAllowedParentOrigin } from "./parentOrigin.js";

const PARENT_ORIGIN = detectParentOrigin();

function toHost(message: FromPanel): void {
  if (!PARENT_ORIGIN) return;
  parent.postMessage(message, PARENT_ORIGIN);
}

function hashParam(name: string): string | null {
  return new URLSearchParams(window.location.hash.slice(1)).get(name);
}

export function initialTheme(): Theme {
  const hinted = hashParam("theme");
  if (hinted === "light" || hinted === "dark") return hinted;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function hintedMode(): ThemeMode {
  return enumValue(hashParam("mode"), THEME_MODES, "auto");
}

export function syncRootTheme(theme: Theme): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export function applyHintedTheme(): void {
  syncRootTheme(resolveTheme(hintedMode(), initialTheme()));
}

const closePanel = (): void => toHost({ channel: PANEL_CHANNEL, type: "close" });
const movePanel = (dx: number, dy: number): void => toHost({ channel: PANEL_CHANNEL, type: "move", dx, dy });
const persistPanel = (): void => toHost({ channel: PANEL_CHANNEL, type: "persist" });
const setHostShrunk = (shrunk: boolean): void => toHost({ channel: PANEL_CHANNEL, type: "setShrunk", shrunk });

export function useHostChannel(onClear: () => void) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [shrunk, setShrunk] = useState(false);
  const [pageTheme, setPageTheme] = useState<Theme>(initialTheme);
  const sawHostShrunk = useRef(false);

  useEffect(() => {
    void loadPanelState().then((state) => {
      if (!sawHostShrunk.current) setShrunk(state.shrunk);
    });
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== parent || !isAllowedParentOrigin(event.origin)) return;
      const data: unknown = event.data;
      if (!isToPanel(data)) return;
      if (data.type === "theme") setPageTheme(data.theme);
      else if (data.type === "shrunk") {
        sawHostShrunk.current = true;
        setShrunk(data.shrunk);
      } else if (data.type === "clear") {
        setSnapshot(null);
        onClear();
      } else setSnapshot(data.payload);
    };
    window.addEventListener("message", onMessage);
    toHost({ channel: PANEL_CHANNEL, type: "ready" });
    return () => window.removeEventListener("message", onMessage);
  }, []);

  const toggleShrunk = useCallback(() => setHostShrunk(!shrunk), [shrunk]);

  return { snapshot, shrunk, pageTheme, closePanel, movePanel, persistPanel, setHostShrunk, toggleShrunk };
}
