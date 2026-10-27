import type { LayoutClient, LayoutFormat } from "./graphviz.js";

export const LAYOUT_CACHE_DB = "graphy-layouts";
export const LAYOUT_CACHE_VERSION = 1;
export const LAYOUT_CACHE_LIMITS = {
  maxEntries: 500,
  maxBytes: 16 * 1024 * 1024,
  maxOutput: 2 * 1024 * 1024,
  lookupMs: 250,
  pruneEvery: 25,
};

export type LayoutCacheLimits = typeof LAYOUT_CACHE_LIMITS;

const STORE = "layouts";
const RECENCY = "recency";

interface Entry {
  key: string;
  output: string;
  used: number;
  size: number;
}

export interface LayoutCache {
  warm(): void;
  get(key: string): Promise<string | undefined>;
  set(key: string, output: string): Promise<void>;
}

export async function layoutCacheKey(engine: string, format: LayoutFormat, dot: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${format}\n${dot}`));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${engine}:${format}:${hex}`;
}

function request<T>(pending: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    pending.onsuccess = () => resolve(pending.result);
    pending.onerror = () => reject(pending.error);
  });
}

function committed(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = factory.open(LAYOUT_CACHE_DB, LAYOUT_CACHE_VERSION);
    opening.onupgradeneeded = () => {
      const db = opening.result;
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
      db.createObjectStore(STORE, { keyPath: "key" }).createIndex(RECENCY, ["used", "size"]);
    };
    opening.onblocked = () => reject(new Error("Layout cache upgrade is blocked."));
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function prune(db: IDBDatabase, { maxEntries, maxBytes }: LayoutCacheLimits): Promise<void> {
  const transaction = db.transaction(STORE, "readwrite");
  const store = transaction.objectStore(STORE);
  const cursor = store.index(RECENCY).openKeyCursor(null, "prev");
  let entries = 0;
  let bytes = 0;
  cursor.onsuccess = () => {
    const at = cursor.result;
    if (!at) return;
    const size = Array.isArray(at.key) && typeof at.key[1] === "number" ? at.key[1] : maxBytes;
    entries += 1;
    bytes += size;
    if (entries > maxEntries || bytes > maxBytes) store.delete(at.primaryKey);
    at.continue();
  };
  return committed(transaction);
}

function isEntry(value: unknown): value is Entry {
  return typeof value === "object" && value !== null && typeof (value as Partial<Entry>).output === "string";
}

export function createLayoutCache(
  factory: () => IDBFactory | undefined = () => globalThis.indexedDB,
  limits: LayoutCacheLimits = LAYOUT_CACHE_LIMITS,
  now: () => number = Date.now,
): LayoutCache {
  let connection: Promise<IDBDatabase | null> | null = null;
  let writes = 0;

  const connect = (): Promise<IDBDatabase | null> => {
    connection ??= Promise.resolve()
      .then(() => {
        const idb = factory();
        return idb ? open(idb) : null;
      })
      .catch(() => null);
    return connection;
  };

  const lookup = async (key: string): Promise<string | undefined> => {
    const db = await connect();
    if (!db) return undefined;
    const transaction = db.transaction(STORE, "readwrite");
    const store = transaction.objectStore(STORE);
    const entry: unknown = await request(store.get(key));
    if (!isEntry(entry)) return undefined;
    store.put({ ...entry, used: now() });
    return entry.output;
  };

  return {
    warm() {
      void connect();
    },
    get(key) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(undefined), limits.lookupMs);
        const settle = (output: string | undefined): void => {
          clearTimeout(timer);
          resolve(output);
        };
        lookup(key).then(settle, () => settle(undefined));
      });
    },
    async set(key, output) {
      if (output.length > limits.maxOutput) return;
      try {
        const db = await connect();
        if (!db) return;
        const transaction = db.transaction(STORE, "readwrite");
        transaction.objectStore(STORE).put({ key, output, used: now(), size: output.length } satisfies Entry);
        await committed(transaction);
        if (writes % limits.pruneEvery === 0) await prune(db, limits);
        writes += 1;
      } catch {
        return;
      }
    },
  };
}

export function cachedLayouts(client: LayoutClient, cache: LayoutCache, engine: string): LayoutClient {
  return {
    async layout(dot, format = "svg") {
      const key = await layoutCacheKey(engine, format, dot).catch(() => null);
      const hit = key === null ? undefined : await cache.get(key);
      if (hit !== undefined) return hit;
      const output = await client.layout(dot, format);
      if (key !== null) void cache.set(key, output);
      return output;
    },
    warm() {
      client.warm();
      cache.warm();
    },
  };
}
