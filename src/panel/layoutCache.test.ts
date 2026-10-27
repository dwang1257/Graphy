import { IDBFactory } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LayoutClient } from "./graphviz.js";
import {
  cachedLayouts,
  createLayoutCache,
  LAYOUT_CACHE_DB,
  LAYOUT_CACHE_LIMITS,
  LAYOUT_CACHE_VERSION,
  layoutCacheKey,
  type LayoutCacheLimits,
} from "./layoutCache.js";

let factory: IDBFactory;
let clock: number;

const tick = (): number => (clock += 1);

function cache(limits: Partial<LayoutCacheLimits> = {}) {
  return createLayoutCache(() => factory, { ...LAYOUT_CACHE_LIMITS, ...limits }, tick);
}

async function storedKeys(): Promise<string[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = factory.open(LAYOUT_CACHE_DB, LAYOUT_CACHE_VERSION);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
    const reading = db.transaction("layouts").objectStore("layouts").getAllKeys();
    reading.onsuccess = () => resolve(reading.result);
    reading.onerror = () => reject(reading.error);
  });
  db.close();
  return keys.map(String).sort();
}

function fakeClient(outputs: Record<string, string> = {}) {
  const calls: Array<[string, string]> = [];
  const client: LayoutClient & { warmed: number } = {
    warmed: 0,
    layout: vi.fn(async (dot: string, format = "svg") => {
      calls.push([dot, format]);
      const output = outputs[dot];
      if (output === undefined) throw new Error(`no layout for ${dot}`);
      return `${format}:${output}`;
    }),
    warm() {
      client.warmed += 1;
    },
  };
  return { client, calls };
}

beforeEach(() => {
  factory = new IDBFactory();
  clock = 0;
});

describe("layoutCacheKey", () => {
  it("hashes the engine, format and dot into a stable key", async () => {
    const key = await layoutCacheKey("/assets/graphviz.worker-abc.js", "svg", "digraph { a -> b }");
    expect(key).toMatch(/^\/assets\/graphviz\.worker-abc\.js:svg:[0-9a-f]{64}$/);
    await expect(layoutCacheKey("/assets/graphviz.worker-abc.js", "svg", "digraph { a -> b }")).resolves.toBe(key);
    await expect(layoutCacheKey("/assets/graphviz.worker-abc.js", "json", "digraph { a -> b }")).resolves.not.toBe(key);
    await expect(layoutCacheKey("/assets/graphviz.worker-def.js", "svg", "digraph { a -> b }")).resolves.not.toBe(key);
    await expect(layoutCacheKey("/assets/graphviz.worker-abc.js", "svg", "digraph { a -> c }")).resolves.not.toBe(key);
  });
});

describe("createLayoutCache", () => {
  it("misses on an empty cache and keeps outputs across instances", async () => {
    const first = cache();
    await expect(first.get("k")).resolves.toBeUndefined();
    await first.set("k", "<svg/>");
    await expect(first.get("k")).resolves.toBe("<svg/>");
    await expect(cache().get("k")).resolves.toBe("<svg/>");
  });

  it("evicts the least recently used entries beyond the entry limit", async () => {
    const layouts = cache({ maxEntries: 3, pruneEvery: 1 });
    await layouts.set("a", "A");
    await layouts.set("b", "B");
    await layouts.set("c", "C");
    await expect(layouts.get("a")).resolves.toBe("A");
    await layouts.set("d", "D");
    expect(await storedKeys()).toEqual(["a", "c", "d"]);
  });

  it("evicts the oldest entries beyond the byte limit", async () => {
    const layouts = cache({ maxBytes: 10, pruneEvery: 1 });
    await layouts.set("a", "1234");
    await layouts.set("b", "1234");
    await layouts.set("c", "1234");
    expect(await storedKeys()).toEqual(["b", "c"]);
  });

  it("prunes on the first write of a session and then periodically", async () => {
    const seeded = cache({ pruneEvery: 1000 });
    for (const key of ["a", "b", "c", "d"]) await seeded.set(key, key);
    const layouts = cache({ maxEntries: 2, pruneEvery: 3 });
    await layouts.set("e", "e");
    expect(await storedKeys()).toEqual(["d", "e"]);
    await layouts.set("f", "f");
    await layouts.set("g", "g");
    expect(await storedKeys()).toEqual(["d", "e", "f", "g"]);
    await layouts.set("h", "h");
    expect(await storedKeys()).toEqual(["g", "h"]);
  });

  it("skips outputs larger than the per-entry limit", async () => {
    const layouts = cache({ maxOutput: 3 });
    await layouts.set("big", "1234");
    await layouts.set("small", "123");
    expect(await storedKeys()).toEqual(["small"]);
  });

  it("treats malformed entries as misses", async () => {
    const layouts = cache();
    await layouts.set("k", "<svg/>");
    const db = await new Promise<IDBDatabase>((resolve) => {
      const opening = factory.open(LAYOUT_CACHE_DB, LAYOUT_CACHE_VERSION);
      opening.onsuccess = () => resolve(opening.result);
    });
    await new Promise<void>((resolve) => {
      const transaction = db.transaction("layouts", "readwrite");
      transaction.objectStore("layouts").put({ key: "k", output: 42, used: 1, size: 1 });
      transaction.oncomplete = () => resolve();
    });
    db.close();
    await expect(layouts.get("k")).resolves.toBeUndefined();
  });

  it("fails open when IndexedDB is missing, throws or never answers", async () => {
    const missing = createLayoutCache(() => undefined);
    await expect(missing.get("k")).resolves.toBeUndefined();
    await expect(missing.set("k", "v")).resolves.toBeUndefined();

    const throwing = createLayoutCache(() => {
      throw new Error("denied");
    });
    throwing.warm();
    await expect(throwing.get("k")).resolves.toBeUndefined();
    await expect(throwing.set("k", "v")).resolves.toBeUndefined();

    const broken = { open: () => { throw new Error("SecurityError"); } } as unknown as IDBFactory;
    await expect(createLayoutCache(() => broken).get("k")).resolves.toBeUndefined();

    const silent = { open: () => ({}) } as unknown as IDBFactory;
    const hanging = createLayoutCache(() => silent, { ...LAYOUT_CACHE_LIMITS, lookupMs: 5 });
    await expect(hanging.get("k")).resolves.toBeUndefined();
  });
});

describe("cachedLayouts", () => {
  it("reads through the cache before asking the worker", async () => {
    const { client, calls } = fakeClient({ "digraph { a }": "A" });
    const layouts = cachedLayouts(client, cache(), "engine-1");
    await expect(layouts.layout("digraph { a }")).resolves.toBe("svg:A");
    await vi.waitFor(async () => expect((await storedKeys()).length).toBe(1));
    await expect(layouts.layout("digraph { a }")).resolves.toBe("svg:A");
    await expect(cachedLayouts(client, cache(), "engine-1").layout("digraph { a }")).resolves.toBe("svg:A");
    expect(calls).toEqual([["digraph { a }", "svg"]]);
  });

  it("keys the cache by format and engine", async () => {
    const { client, calls } = fakeClient({ g: "G" });
    const store = cache();
    await expect(cachedLayouts(client, store, "engine-1").layout("g", "svg")).resolves.toBe("svg:G");
    await vi.waitFor(async () => expect((await storedKeys()).length).toBe(1));
    await expect(cachedLayouts(client, store, "engine-1").layout("g", "json")).resolves.toBe("json:G");
    await expect(cachedLayouts(client, store, "engine-2").layout("g", "svg")).resolves.toBe("svg:G");
    expect(calls).toEqual([
      ["g", "svg"],
      ["g", "json"],
      ["g", "svg"],
    ]);
  });

  it("propagates worker errors without caching them", async () => {
    const { client, calls } = fakeClient();
    const layouts = cachedLayouts(client, cache(), "engine-1");
    await expect(layouts.layout("bad")).rejects.toThrow("no layout for bad");
    await expect(layouts.layout("bad")).rejects.toThrow("no layout for bad");
    expect(calls).toHaveLength(2);
    expect(await storedKeys()).toEqual([]);
  });

  it("falls back to the worker when the cache is unavailable", async () => {
    const { client, calls } = fakeClient({ g: "G" });
    const layouts = cachedLayouts(client, createLayoutCache(() => undefined), "engine-1");
    await expect(layouts.layout("g")).resolves.toBe("svg:G");
    await expect(layouts.layout("g")).resolves.toBe("svg:G");
    expect(calls).toHaveLength(2);
  });

  it("warms both the worker and the cache connection", async () => {
    const { client } = fakeClient();
    const opened = vi.fn(() => factory);
    cachedLayouts(client, createLayoutCache(opened), "engine-1").warm();
    expect(client.warmed).toBe(1);
    await vi.waitFor(() => expect(opened).toHaveBeenCalledTimes(1));
  });
});
