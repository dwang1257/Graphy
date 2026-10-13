import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { DEFAULT_SETTINGS, type Settings } from "../settings/schema.js";
import { withLibrary } from "../settings/library.js";
import { extractImages, mergeImages, sameImages, sameSettings } from "../settings/split.js";
import { loadSettings, onSettingsChanged, saveSettings } from "../settings/storage.js";

import { compactSettingsImages } from "./imageUpload.js";
import type { SettingsUpdate } from "./SettingsDrawer.js";

export const SETTINGS_SAVE_DELAY_MS = 300;

export function useSettingsStore(): {
  settings: Settings;
  settingsLoaded: boolean;
  updateSettings: (update: SettingsUpdate) => void;
} {
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const settingsRef = useRef(settings);
  const saveTimer = useRef<number | undefined>(undefined);

  const commitSettings = useCallback((next: Settings) => {
    settingsRef.current = next;
    setSettingsState(next);
  }, []);

  const flushSettingsSave = useCallback(() => {
    if (saveTimer.current === undefined) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    void saveSettings(settingsRef.current);
  }, []);

  const updateSettings = useCallback((update: SettingsUpdate) => {
    const prev = settingsRef.current;
    const next = withLibrary(typeof update === "function" ? update(prev) : update);
    if (next === prev) return;
    commitSettings(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushSettingsSave, SETTINGS_SAVE_DELAY_MS);
  }, [commitSettings, flushSettingsSave]);

  useEffect(() => {
    void loadSettings().then(async (loaded) => {
      commitSettings(loaded);
      setSettingsLoaded(true);
      const compacted = await compactSettingsImages(loaded);
      if (compacted === loaded) return;
      updateSettings((prev) =>
        sameImages(extractImages(prev), extractImages(loaded)) ? mergeImages(prev, extractImages(compacted)) : prev,
      );
    });
    const stop = onSettingsChanged((update) => {
      const prev = settingsRef.current;
      const next = update(prev);
      if (!sameSettings(prev, next)) commitSettings(next);
    });
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") flushSettingsSave();
    };

    window.addEventListener("pagehide", flushSettingsSave);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flushSettingsSave);
      document.removeEventListener("visibilitychange", onVisibility);
      flushSettingsSave();
      stop();
    };
  }, []);

  return { settings, settingsLoaded, updateSettings };
}
