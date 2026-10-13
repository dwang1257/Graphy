import { IMAGE_SLOTS, THEMES, type ImageSlot, type Settings } from "../settings/schema.js";

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_DIMENSION = 8192;
export const ACCEPTED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/bmp"];
export const UPLOAD_ERROR = "Graphy could not read that image. Try another image file.";

export interface ImageBudget {
  dimension: number;
  chars: number;
}

export const IMAGE_BUDGETS: Record<ImageSlot, ImageBudget> = {
  backgroundImage: { dimension: 2048, chars: 1_500_000 },
  nodeBackgroundImage: { dimension: 512, chars: 200_000 },
};

const QUALITIES = [0.85, 0.7, 0.55];
const MIN_DIMENSION = 64;

interface ImageDimensions {
  width: number;
  height: number;
}

export interface ImageUploadPlatform {
  decode: (file: Blob) => Promise<ImageDimensions>;
  encode: (file: Blob, size: ImageDimensions, quality: number) => Promise<string>;
  readAsDataUrl: (file: Blob) => Promise<string>;
  toBlob: (dataUrl: string) => Promise<Blob>;
}

function readBlob(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error(UPLOAD_ERROR));
      }
    };
    reader.onerror = () => reject(new Error(UPLOAD_ERROR));
    reader.onabort = () => reject(new Error(UPLOAD_ERROR));
    reader.readAsDataURL(file);
  });
}

const browserPlatform: ImageUploadPlatform = {
  async decode(file): Promise<ImageDimensions> {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
      return { width: image.naturalWidth, height: image.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  async encode(file, size, quality): Promise<string> {
    const bitmap = await createImageBitmap(file, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "high",
    });
    try {
      const canvas = new OffscreenCanvas(size.width, size.height);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error(UPLOAD_ERROR);
      ctx.drawImage(bitmap, 0, 0);
      return await readBlob(await canvas.convertToBlob({ type: "image/webp", quality }));
    } finally {
      bitmap.close();
    }
  },
  readAsDataUrl: readBlob,
  async toBlob(dataUrl): Promise<Blob> {
    return (await fetch(dataUrl)).blob();
  },
};

function scaledTo(dimensions: ImageDimensions, limit: number): ImageDimensions {
  const scale = Math.min(1, limit / Math.max(dimensions.width, dimensions.height));
  return {
    width: Math.max(1, Math.round(dimensions.width * scale)),
    height: Math.max(1, Math.round(dimensions.height * scale)),
  };
}

async function fitImage(
  file: Blob,
  dimensions: ImageDimensions,
  budget: ImageBudget,
  platform: ImageUploadPlatform,
): Promise<string> {
  const withinDimension = Math.max(dimensions.width, dimensions.height) <= budget.dimension;
  if (withinDimension && Math.ceil(file.size / 3) * 4 < budget.chars) {
    const original = await platform.readAsDataUrl(file);
    if (original.length <= budget.chars) return original;
  }

  let size = scaledTo(dimensions, budget.dimension);
  for (;;) {
    for (const quality of QUALITIES) {
      const encoded = await platform.encode(file, size, quality);
      if (encoded.length <= budget.chars) return encoded;
    }
    const longest = Math.max(size.width, size.height);
    if (longest <= MIN_DIMENSION) throw new Error(UPLOAD_ERROR);
    size = scaledTo(size, Math.max(MIN_DIMENSION, Math.floor(longest / 2)));
  }
}

export async function readImageDataUrl(
  file: Pick<File, "size" | "type">,
  slot: ImageSlot,
  platform: ImageUploadPlatform = browserPlatform,
): Promise<string> {
  const type = file.type.toLowerCase();
  if (!type.startsWith("image/")) {
    throw new Error("Choose an image file.");
  }
  if (!ACCEPTED_IMAGE_TYPES.includes(type)) {
    throw new Error("Choose a PNG, JPEG, WebP, GIF, AVIF, or BMP image.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error("Image must be 20 MB or smaller.");
  }

  let dimensions: ImageDimensions;
  try {
    dimensions = await platform.decode(file as Blob);
  } catch {
    throw new Error(UPLOAD_ERROR);
  }
  if (
    dimensions.width > MAX_IMAGE_DIMENSION ||
    dimensions.height > MAX_IMAGE_DIMENSION ||
    dimensions.width <= 0 ||
    dimensions.height <= 0
  ) {
    throw new Error("Image dimensions must be 8192 × 8192 pixels or smaller.");
  }

  try {
    return await fitImage(file as Blob, dimensions, IMAGE_BUDGETS[slot], platform);
  } catch {
    throw new Error(UPLOAD_ERROR);
  }
}

export async function compactImageDataUrl(
  dataUrl: string,
  slot: ImageSlot,
  platform: ImageUploadPlatform = browserPlatform,
): Promise<string> {
  const budget = IMAGE_BUDGETS[slot];
  if (dataUrl.length <= budget.chars) return dataUrl;
  const blob = await platform.toBlob(dataUrl);
  return fitImage(blob, await platform.decode(blob), budget, platform);
}

export async function compactSettingsImages(
  settings: Settings,
  platform: ImageUploadPlatform = browserPlatform,
): Promise<Settings> {
  let next = settings;
  for (const slot of IMAGE_SLOTS) {
    const urls = new Set(settings.library[slot]);
    for (const mode of THEMES) {
      const url = settings[mode][slot];
      if (url) urls.add(url);
    }
    const compacted = new Map<string, string>();
    for (const url of urls) {
      try {
        const smaller = await compactImageDataUrl(url, slot, platform);
        if (smaller !== url) compacted.set(url, smaller);
      } catch {
        continue;
      }
    }
    if (compacted.size === 0) continue;
    const swap = (url: string): string => compacted.get(url) ?? url;
    next = {
      ...next,
      library: { ...next.library, [slot]: next.library[slot].map(swap) },
    };
    for (const mode of THEMES) {
      const url = next[mode][slot];
      if (url) next = { ...next, [mode]: { ...next[mode], [slot]: swap(url) } };
    }
  }
  return next;
}
