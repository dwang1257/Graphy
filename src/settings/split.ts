import { EMPTY_LIBRARY, IMAGE_SLOTS, THEMES, asRecord, type ImageLibrary, type ImageSlot, type Settings } from "./schema.js";

type PaletteImages = Record<ImageSlot, string | null>;

export interface ImageAssets {
  library: ImageLibrary;
  light: PaletteImages;
  dark: PaletteImages;
}

type StoredRef = number | string | null;

export interface StoredImages {
  library: ImageLibrary;
  light: Record<ImageSlot, StoredRef>;
  dark: Record<ImageSlot, StoredRef>;
}

const NO_IMAGES: PaletteImages = { backgroundImage: null, nodeBackgroundImage: null };

const EMPTY_IMAGES: ImageAssets = { library: EMPTY_LIBRARY, light: NO_IMAGES, dark: NO_IMAGES };

function asImage(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function libraryFrom(raw: unknown): ImageLibrary {
  const o = asRecord(raw);
  const entries = (value: unknown): string[] =>
    Array.isArray(value) ? [...new Set(value.map(asImage).filter((url): url is string => url !== null))] : [];
  return { backgroundImage: entries(o.backgroundImage), nodeBackgroundImage: entries(o.nodeBackgroundImage) };
}

function paletteImages(raw: unknown, library: ImageLibrary): PaletteImages {
  const o = asRecord(raw);
  const resolve = (slot: ImageSlot): string | null => {
    const ref = o[slot];
    return typeof ref === "number" ? (library[slot][ref] ?? null) : asImage(ref);
  };
  return { backgroundImage: resolve("backgroundImage"), nodeBackgroundImage: resolve("nodeBackgroundImage") };
}

function paletteOf(settings: Settings, theme: "light" | "dark"): PaletteImages {
  return {
    backgroundImage: settings[theme].backgroundImage,
    nodeBackgroundImage: settings[theme].nodeBackgroundImage,
  };
}

export function stripImages(settings: Settings): Omit<Settings, "library"> {
  const { library: _library, ...style } = mergeImages(settings, EMPTY_IMAGES);
  return style;
}

export function extractImages(settings: Settings): ImageAssets {
  return { library: settings.library, light: paletteOf(settings, "light"), dark: paletteOf(settings, "dark") };
}

export function sameImages(a: ImageAssets, b: ImageAssets): boolean {
  return (
    THEMES.every((theme) => IMAGE_SLOTS.every((slot) => a[theme][slot] === b[theme][slot])) &&
    IMAGE_SLOTS.every((slot) => {
      const x = a.library[slot];
      const y = b.library[slot];
      return x.length === y.length && x.every((url, i) => url === y[i]);
    })
  );
}

export function mergeImages(settings: Settings, images: ImageAssets): Settings {
  return {
    ...settings,
    light: { ...settings.light, ...images.light },
    dark: { ...settings.dark, ...images.dark },
    library: images.library,
  };
}

export function sanitizeImageAssets(stored: unknown): ImageAssets {
  const raw = asRecord(stored);
  const library = libraryFrom(raw.library);
  return { library, light: paletteImages(raw.light, library), dark: paletteImages(raw.dark, library) };
}

export function encodeImageAssets(images: ImageAssets): StoredImages {
  const refs = (palette: PaletteImages): Record<ImageSlot, StoredRef> => {
    const ref = (slot: ImageSlot): StoredRef => {
      const url = palette[slot];
      if (url === null) return null;
      const index = images.library[slot].indexOf(url);
      return index === -1 ? url : index;
    };
    return { backgroundImage: ref("backgroundImage"), nodeBackgroundImage: ref("nodeBackgroundImage") };
  };
  return { library: images.library, light: refs(images.light), dark: refs(images.dark) };
}

export function sameSettings(a: Settings, b: Settings): boolean {
  if (a === b) return true;
  return sameImages(extractImages(a), extractImages(b)) && JSON.stringify(stripImages(a)) === JSON.stringify(stripImages(b));
}
