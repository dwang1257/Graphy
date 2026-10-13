import { afterEach, expect, test, vi } from "vitest";

const pageMessages: string[] = [];
const panelMessages: Array<{ channel: string; type: string }> = [];
const scripts: Array<{ src: string; fireLoad(): void }> = [];

const hosts: FakePanelHost[] = [];
const storage = { saved: true };

class FakePanelHost {
  restored = Promise.resolve(storage.saved);
  isOpen = false;
  private readonly onOpenChange?: (open: boolean) => void;

  constructor(_url: string, options: { onOpenChange?: (open: boolean) => void } = {}) {
    this.onOpenChange = options.onOpenChange;
    hosts.push(this);
  }

  open(): void {
    this.isOpen = true;
    this.onOpenChange?.(true);
  }

  close(): void {
    this.isOpen = false;
    this.onOpenChange?.(false);
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  destroy(): void {}

  send(message: { channel: string; type: string }): void {
    panelMessages.push(message);
  }
}

vi.mock("./host.js", () => ({ PanelHost: FakePanelHost }));
vi.mock("./pageTrace.js", () => ({
  notifyPageHooks: (enabled: boolean) => pageMessages.push(`hooks:${enabled}`),
  notifyPageTrace: (enabled: boolean) => pageMessages.push(`trace:${enabled}`),
}));

function fakeNavigation(locationState: { pathname: string }) {
  const listeners: Array<() => void> = [];
  return {
    addEventListener: (type: string, listener: () => void) => {
      if (type === "currententrychange") listeners.push(listener);
    },
    removeEventListener: (type: string, listener: () => void) => {
      if (type === "currententrychange") listeners.splice(listeners.indexOf(listener), 1);
    },
    go: (path: string) => {
      locationState.pathname = path;
      for (const listener of [...listeners]) listener();
    },
  };
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  pageMessages.length = 0;
  panelMessages.length = 0;
  scripts.length = 0;
  hosts.length = 0;
  storage.saved = true;
});

function installContentPage(pathname: string, options: { challenge?: boolean } = {}) {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const runtimeListeners: Array<(message: unknown) => void> = [];
  const locationState = { pathname, origin: "https://leetcode.com" };
  const navigationState = fakeNavigation(locationState);
  const fakeWindow = {
    addEventListener: (type: string, listener: (...args: unknown[]) => void) => {
      const entries = listeners.get(type) ?? [];
      entries.push(listener);
      listeners.set(type, entries);
    },
    removeEventListener: (type: string, listener: (...args: unknown[]) => void) => {
      const entries = listeners.get(type) ?? [];
      entries.splice(entries.indexOf(listener), 1);
    },
  };
  const fakeDocument = {
    readyState: "complete",
    body: {},
    documentElement: {},
    head: {
      prepend: (script: {
        src: string;
        addEventListener(type: string, listener: () => void): void;
        remove(): void;
        fireLoad(): void;
      }) => {
        scripts.push({ src: script.src, fireLoad: () => script.fireLoad() });
      },
    },
    createElement: () => {
      let loadListener: (() => void) | undefined;
      return {
        async: false,
        src: "",
        addEventListener: (type: string, listener: () => void) => {
          if (type === "load") loadListener = listener;
        },
        remove: () => undefined,
        fireLoad: () => loadListener?.(),
      };
    },
    getElementById: () => null,
    querySelector: (selector: string) =>
      options.challenge && selector.includes("challenge-platform") ? {} : null,
  };

  vi.stubGlobal("window", fakeWindow);
  vi.stubGlobal("document", fakeDocument);
  vi.stubGlobal("location", locationState);
  vi.stubGlobal("navigation", navigationState);
  const runtime: { id?: string; getURL(path: string): string; onMessage: { addListener(listener: (message: unknown) => void): void } } = {
    id: "graphy",
    getURL: (path: string) => {
      if (!runtime.id) throw new Error("Extension context invalidated.");
      return `chrome-extension://graphy/${path}`;
    },
    onMessage: { addListener: (listener) => runtimeListeners.push(listener) },
  };
  vi.stubGlobal("chrome", { runtime });
  const toggle = () => {
    for (const listener of runtimeListeners) listener({ type: "graphy:toggle" });
  };
  const postPage = (data: unknown) => {
    for (const listener of listeners.get("message") ?? []) {
      listener({ source: fakeWindow, origin: "https://leetcode.com", data });
    }
  };
  const invalidate = () => {
    delete runtime.id;
  };
  return { listeners, navigationState, fakeWindow, toggle, postPage, invalidate };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function snapshotOf(cases: string[], params: Array<{ name: string; type: string }> = []) {
  return { channel: "graphy:page", type: "snapshot", payload: { cases, code: "", lang: "python3", slug: "s", source: "editor", at: 1, params } };
}

test("enables tracing and hooks once the lazily injected page script loads on first open", async () => {
  installContentPage("/problems/first/");
  await import("./index.js");
  await Promise.resolve();
  expect(scripts).toHaveLength(0);

  hosts[0]?.open();
  expect(scripts).toHaveLength(1);
  expect(pageMessages).toEqual([]);

  scripts[0]?.fireLoad();
  expect(pageMessages).toEqual(["trace:true", "hooks:true"]);

  hosts[0]?.close();
  expect(pageMessages).toEqual(["trace:true", "hooks:true", "trace:false", "hooks:false"]);

  hosts[0]?.open();
  expect(scripts).toHaveLength(1);
  expect(pageMessages.slice(-2)).toEqual(["trace:true", "hooks:true"]);
});

test("sends the latest desired state when the page script finishes loading after the panel closed", async () => {
  installContentPage("/problems/first/");
  await import("./index.js");
  await Promise.resolve();

  hosts[0]?.open();
  hosts[0]?.close();
  expect(pageMessages).toEqual([]);

  scripts[0]?.fireLoad();
  expect(pageMessages).toEqual(["trace:false", "hooks:false"]);
});

test("injects once on problem entry, toggles hooks across SPA navigation, and clears the panel", async () => {
  const { listeners, navigationState, fakeWindow } = installContentPage("/discuss/example");

  await import("./index.js");
  expect(scripts).toHaveLength(0);
  expect(pageMessages).toEqual([]);

  navigationState.go("/problems/first");
  await Promise.resolve();
  expect(scripts).toHaveLength(0);
  expect(pageMessages).toEqual([]);

  hosts[0]?.open();
  expect(scripts).toHaveLength(1);
  scripts[0]?.fireLoad();
  expect(pageMessages).toEqual(["trace:true", "hooks:true"]);

  const clearCountBeforeForeignMessage = panelMessages.filter((message) => message.type === "clear").length;
  for (const listener of listeners.get("message") ?? []) {
    listener({
      source: fakeWindow,
      origin: "https://attacker.example",
      data: { channel: "graphy:page", type: "clear" },
    });
  }
  expect(panelMessages.filter((message) => message.type === "clear")).toHaveLength(
    clearCountBeforeForeignMessage,
  );

  const snapshot = {
    cases: ["[1]"],
    code: "",
    lang: "cpp",
    slug: "first",
    source: "editor",
    at: 1,
  };
  for (const listener of listeners.get("message") ?? []) {
    listener({ source: fakeWindow, origin: "https://leetcode.com", data: { channel: "graphy:page", type: "snapshot", payload: snapshot } });
  }
  expect(panelMessages.filter((message) => message.type === "snapshot")).toHaveLength(1);

  navigationState.go("/problems/first/editorial/");
  await Promise.resolve();
  expect(pageMessages.length).toBeGreaterThan(2);
  expect(pageMessages.filter((message) => message.endsWith(":false"))).toEqual([]);
  expect(panelMessages.some((message) => message.type === "clear")).toBe(false);

  navigationState.go("/problems/second");
  await Promise.resolve();
  expect(scripts).toHaveLength(1);
  expect(pageMessages.filter((message) => message.endsWith(":false"))).toEqual([]);
  expect(panelMessages.some((message) => message.type === "clear")).toBe(false);

  for (const listener of listeners.get("message") ?? []) {
    listener({ source: fakeWindow, origin: "https://leetcode.com", data: { channel: "graphy:page", type: "clear" } });
  }
  expect(panelMessages.filter((message) => message.type === "clear")).toHaveLength(1);

  navigationState.go("/discuss/next");
  await Promise.resolve();
  expect(pageMessages.slice(-2)).toEqual(["trace:false", "hooks:false"]);
  expect(panelMessages.filter((message) => message.type === "clear")).toHaveLength(2);
});

test("ignores the toolbar toggle off problem pages and mounts on problem pages", async () => {
  const { toggle, navigationState } = installContentPage("/problemset/");
  await import("./index.js");

  toggle();
  expect(hosts).toHaveLength(0);

  navigationState.go("/problems/two-sum/");
  await settle();
  expect(hosts).toHaveLength(1);
  toggle();
  expect(hosts[0]?.isOpen).toBe(true);
});

test("mounts on contest problem pages", async () => {
  const { navigationState } = installContentPage("/contest/weekly-contest-400/problems/two-sum/");
  await import("./index.js");
  expect(hosts).toHaveLength(1);

  navigationState.go("/contest/weekly-contest-400/");
  await settle();
  navigationState.go("/contest/weekly-contest-400/problems/other/description/");
  await settle();
  expect(hosts).toHaveLength(2);
});

test("does not mount on the Cloudflare security verification page", async () => {
  const { toggle } = installContentPage("/problems/path-sum/description/", { challenge: true });
  await import("./index.js");
  await settle();
  toggle();
  expect(hosts).toHaveLength(0);
  expect(scripts).toHaveLength(0);
});

test("keeps the panel closed once a panel state was saved", async () => {
  const { postPage } = installContentPage("/problems/invert-binary-tree/");
  await import("./index.js");
  await settle();

  expect(scripts).toHaveLength(0);
  postPage(snapshotOf(["[4,2,7,1,3,6,9]"], [{ name: "root", type: "TreeNode" }]));
  expect(hosts[0]?.isOpen).toBe(false);
});

test("on first run, reads the page while closed and opens only when a structure is detected", async () => {
  storage.saved = false;
  const { postPage, navigationState } = installContentPage("/problems/two-sum/");
  await import("./index.js");
  await settle();

  expect(scripts).toHaveLength(1);
  scripts[0]?.fireLoad();
  expect(pageMessages).toEqual(["trace:false", "hooks:true"]);

  postPage(snapshotOf(["[2,7,11,15]\n9"], [{ name: "nums", type: "integer[]" }, { name: "target", type: "integer" }]));
  expect(hosts[0]?.isOpen).toBe(false);

  navigationState.go("/problems/invert-binary-tree/");
  await settle();
  postPage(snapshotOf(["[4,2,7,1,3,6,9]"], [{ name: "root", type: "TreeNode" }]));
  expect(hosts[0]?.isOpen).toBe(true);
  expect(pageMessages.slice(-2)).toEqual(["trace:true", "hooks:true"]);

  hosts[0]?.close();
  expect(pageMessages.slice(-2)).toEqual(["trace:false", "hooks:false"]);
  postPage(snapshotOf(["[1,2,3]"], [{ name: "root", type: "TreeNode" }]));
  expect(hosts[0]?.isOpen).toBe(false);
});

test("on first run, hands the snapshot read while closed to a panel opened by hand", async () => {
  storage.saved = false;
  const { postPage, toggle } = installContentPage("/problems/two-sum/");
  await import("./index.js");
  await settle();
  scripts[0]?.fireLoad();
  const twoSum = snapshotOf(["[2,7,11,15]\n9"], [{ name: "nums", type: "integer[]" }, { name: "target", type: "integer" }]);

  postPage(twoSum);
  toggle();
  expect(hosts[0]?.isOpen).toBe(true);
  expect(panelMessages).toEqual([{ channel: "graphy:panel", type: "snapshot", payload: twoSum.payload }]);
});

test("on first run, opens for a structure only the code signature reveals", async () => {
  storage.saved = false;
  const { postPage } = installContentPage("/problems/copy-list-with-random-pointer/");
  await import("./index.js");
  await settle();
  scripts[0]?.fireLoad();
  const pairs = snapshotOf(["[[7,null],[13,0]]"]);

  postPage(pairs);
  expect(hosts[0]?.isOpen).toBe(false);
  postPage({ ...pairs, payload: { ...pairs.payload, code: "class Solution:\n    def copyRandomList(self, head: 'Optional[Node]') -> 'Optional[Node]':\n        head.next.random" } });
  expect(hosts[0]?.isOpen).toBe(true);
});

test("tears down quietly after the extension context is invalidated", async () => {
  const { navigationState, invalidate, listeners } = installContentPage("/problems/first/");
  await import("./index.js");
  await settle();
  hosts[0]?.open();
  scripts[0]?.fireLoad();
  const destroy = vi.spyOn(hosts[0]!, "destroy");

  invalidate();
  expect(() => navigationState.go("/problemset/")).not.toThrow();
  expect(destroy).toHaveBeenCalledTimes(1);
  expect(pageMessages.slice(-2)).toEqual(["trace:false", "hooks:false"]);
  expect(listeners.get("message")).toEqual([]);

  expect(() => navigationState.go("/problems/second/")).not.toThrow();
  expect(hosts).toHaveLength(1);
});

test("drops page snapshots once the extension context is invalidated", async () => {
  const { invalidate, postPage } = installContentPage("/problems/first/");
  await import("./index.js");
  await settle();
  hosts[0]?.open();
  scripts[0]?.fireLoad();
  const destroy = vi.spyOn(hosts[0]!, "destroy");

  invalidate();
  postPage(snapshotOf(["[1]"]));
  expect(panelMessages).toEqual([]);
  expect(destroy).toHaveBeenCalledTimes(1);
});
