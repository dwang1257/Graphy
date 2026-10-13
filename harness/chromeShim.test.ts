import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { installChromeShim } from "./chromeShim.js";

type Shimmed = { chrome: typeof chrome };

let dom: Window;

beforeEach(() => {
  dom = new Window({ url: "http://localhost:5199/harness/" });
  vi.stubGlobal("window", dom);
  vi.stubGlobal("localStorage", dom.localStorage);
  vi.stubGlobal("location", dom.location);
});

afterEach(() => {
  vi.unstubAllGlobals();
  dom.close();
});

async function expectWorkingShim(target: object): Promise<void> {
  const { chrome: api } = target as Shimmed;
  expect(api.runtime.id).toBe("graphy-harness");
  await api.storage.sync.set({ mode: "dark" });
  await expect(api.storage.sync.get("mode")).resolves.toEqual({ mode: "dark" });
}

describe("installChromeShim", () => {
  it("installs when chrome is absent", async () => {
    const target = {};
    installChromeShim(target);
    expect(Object.getOwnPropertyDescriptor(target, "chrome")?.configurable).toBe(true);
    await expectWorkingShim(target);
  });

  it("replaces a configurable chrome", async () => {
    const target = {};
    Object.defineProperty(target, "chrome", { configurable: true, writable: false, value: { loadTimes: () => 0 } });
    installChromeShim(target);
    expect(target).not.toHaveProperty("chrome.loadTimes");
    await expectWorkingShim(target);
  });

  it("replaces a non-configurable but writable chrome like Chrome 150 exposes", async () => {
    const target = {};
    Object.defineProperty(target, "chrome", { configurable: false, writable: true, value: { loadTimes: () => 0 } });
    expect(() => installChromeShim(target)).not.toThrow();
    expect(target).not.toHaveProperty("chrome.loadTimes");
    await expectWorkingShim(target);
  });

  it("merges into a non-configurable read-only chrome object", async () => {
    const existing = { loadTimes: () => 0, runtime: { id: "real" } };
    const target = {};
    Object.defineProperty(target, "chrome", { configurable: false, writable: false, value: existing });
    installChromeShim(target);
    expect((target as Shimmed).chrome).toBe(existing);
    expect(target).toHaveProperty("chrome.loadTimes");
    await expectWorkingShim(target);
  });

  it("fails loudly when chrome cannot be replaced or extended", () => {
    const target = {};
    Object.defineProperty(target, "chrome", { configurable: false, writable: false, value: Object.freeze({}) });
    expect(() => installChromeShim(target)).toThrow(TypeError);
  });

  it("works on the real global object", async () => {
    vi.stubGlobal("chrome", undefined);
    installChromeShim();
    await expectWorkingShim(globalThis);
  });
});
