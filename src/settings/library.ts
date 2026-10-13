import { IMAGE_SLOTS, THEMES, type ImageLibrary, type ImageSlot, type Settings, type Theme } from "./schema.js";

export const LIBRARY_LIMIT = 3;

function inUse(settings: Settings, slot: ImageSlot): Set<string> {
  const used = new Set<string>();
  for (const theme of THEMES) {
    const url = settings[theme][slot];
    if (url) used.add(url);
  }
  return used;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((url, i) => url === b[i]);
}

function fitted(entries: readonly string[], used: Set<string>): string[] {
  const out = [...new Set(entries)];
  for (const url of used) if (!out.includes(url)) out.push(url);
  for (let i = out.length - 1; out.length > LIBRARY_LIMIT && i >= 0; i -= 1) {
    if (!used.has(out[i]!)) out.splice(i, 1);
  }
  return out;
}

export function withLibrary(settings: Settings): Settings {
  let library: ImageLibrary | null = null;
  for (const slot of IMAGE_SLOTS) {
    const current = settings.library[slot];
    const next = fitted(current, inUse(settings, slot));
    if (!sameList(current, next)) library = { ...(library ?? settings.library), [slot]: next };
  }
  return library ? { ...settings, library } : settings;
}

export function pickImage(settings: Settings, theme: Theme, slot: ImageSlot, url: string): Settings {
  const known = settings.library[slot].includes(url);
  if (known && settings[theme][slot] === url) return settings;
  return withLibrary({
    ...settings,
    [theme]: { ...settings[theme], [slot]: url },
    library: known ? settings.library : { ...settings.library, [slot]: [url, ...settings.library[slot]] },
  });
}

export function clearImage(settings: Settings, theme: Theme, slot: ImageSlot): Settings {
  if (settings[theme][slot] === null) return settings;
  return { ...settings, [theme]: { ...settings[theme], [slot]: null } };
}

export function forgetImage(settings: Settings, slot: ImageSlot, url: string): Settings {
  if (!settings.library[slot].includes(url) && !inUse(settings, slot).has(url)) return settings;
  let next: Settings = {
    ...settings,
    library: { ...settings.library, [slot]: settings.library[slot].filter((entry) => entry !== url) },
  };
  for (const theme of THEMES) {
    if (next[theme][slot] === url) next = clearImage(next, theme, slot);
  }
  return next;
}
