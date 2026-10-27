import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createLayoutClient,
  LAYOUT_TIMEOUT_MESSAGE,
  SUPERSEDED_MESSAGE,
  type LayoutPort,
  type LayoutReply,
  type LayoutRequest,
  type WorkerMessage,
} from "./graphviz.js";

class FakePort implements LayoutPort {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  sent: string[] = [];
  formats: string[] = [];
  terminated = false;

  postMessage(request: LayoutRequest): void {
    this.sent.push(request.dot);
    this.formats.push(request.format);
  }

  terminate(): void {
    this.terminated = true;
  }

  reply(data: LayoutReply): void {
    this.onmessage?.({ data } as MessageEvent<WorkerMessage>);
  }

  ready(): void {
    this.onmessage?.({ data: { ready: true } } as MessageEvent<WorkerMessage>);
  }

  crash(): void {
    this.onerror?.({ preventDefault: () => undefined } as ErrorEvent);
  }
}

let ports: FakePort[];

function client(timeoutMs = 5000) {
  return createLayoutClient(() => {
    const port = new FakePort();
    ports.push(port);
    return port;
  }, timeoutMs);
}

function outcome(job: Promise<string>): { value?: string; error?: string } {
  const seen: { value?: string; error?: string } = {};
  job.then(
    (value) => {
      seen.value = value;
    },
    (cause: Error) => {
      seen.error = cause.message;
    },
  );
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  ports = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createLayoutClient", () => {
  it("spawns lazily, sends one layout at a time and reuses the worker", async () => {
    const layouts = client();
    expect(ports).toHaveLength(0);
    const first = layouts.layout("a");
    expect(ports).toHaveLength(1);
    expect(ports[0]!.sent).toEqual(["a"]);
    ports[0]!.reply({ output: "<svg a>" });
    await expect(first).resolves.toBe("<svg a>");
    const second = outcome(layouts.layout("b"));
    expect(ports[0]!.sent).toEqual(["a", "b"]);
    expect(ports[0]!.formats).toEqual(["svg", "svg"]);
    ports[0]!.reply({ error: "syntax error" });
    await Promise.resolve();
    expect(second.error).toBe("syntax error");
    expect(ports).toHaveLength(1);
  });

  it("asks the worker for the requested output format", async () => {
    const layouts = client();
    const json = layouts.layout("a", "json");
    expect(ports[0]!.formats).toEqual(["json"]);
    ports[0]!.reply({ output: "{}" });
    await expect(json).resolves.toBe("{}");
  });

  it("warms the worker before the first layout", () => {
    const layouts = client();
    layouts.warm();
    layouts.warm();
    expect(ports).toHaveLength(1);
    expect(ports[0]!.sent).toEqual([]);
  });

  it("supersedes layouts on a loading worker without restarting it and skips their replies", async () => {
    const layouts = client();
    const slow = outcome(layouts.layout("dense"));
    const stale = outcome(layouts.layout("b"));
    const latest = outcome(layouts.layout("small"));
    await Promise.resolve();
    expect(slow.error).toBe(SUPERSEDED_MESSAGE);
    expect(stale.error).toBe(SUPERSEDED_MESSAGE);
    expect(ports).toHaveLength(1);
    expect(ports[0]!.terminated).toBe(false);
    expect(ports[0]!.sent).toEqual(["dense", "b", "small"]);
    ports[0]!.ready();
    ports[0]!.reply({ output: "DENSE" });
    ports[0]!.reply({ output: "B" });
    await Promise.resolve();
    expect(latest.value).toBeUndefined();
    ports[0]!.reply({ output: "S" });
    await Promise.resolve();
    expect(latest.value).toBe("S");
    const next = outcome(layouts.layout("c"));
    ports[0]!.reply({ output: "C" });
    await Promise.resolve();
    expect(next.value).toBe("C");
  });

  it("abandons a superseded running layout on a ready worker and starts the latest one on a fresh worker", async () => {
    const layouts = client();
    const slow = outcome(layouts.layout("dense"));
    ports[0]!.ready();
    const latest = outcome(layouts.layout("small"));
    await Promise.resolve();
    expect(slow.error).toBe(SUPERSEDED_MESSAGE);
    expect(ports.map((port) => port.terminated)).toEqual([true, false]);
    expect(ports[1]!.sent).toEqual(["small"]);
    ports[0]!.reply({ output: "DENSE" });
    ports[1]!.ready();
    ports[1]!.reply({ output: "S" });
    await Promise.resolve();
    expect(latest.value).toBe("S");
    vi.advanceTimersByTime(10000);
    expect(ports[1]!.terminated).toBe(false);
  });

  it("does not time out while the worker loads the engine", async () => {
    const layouts = client(5000);
    const job = outcome(layouts.layout("a"));
    vi.advanceTimersByTime(60000);
    await Promise.resolve();
    expect(job.error).toBeUndefined();
    expect(ports[0]!.terminated).toBe(false);
    ports[0]!.ready();
    vi.advanceTimersByTime(4999);
    ports[0]!.reply({ output: "A" });
    await Promise.resolve();
    expect(job.value).toBe("A");
    vi.advanceTimersByTime(10000);
    expect(ports[0]!.terminated).toBe(false);
  });

  it("rejects layouts when the engine fails to load", async () => {
    const layouts = client();
    const first = outcome(layouts.layout("a"));
    const second = outcome(layouts.layout("b"));
    ports[0]!.reply({ error: "wasm failed" });
    await Promise.resolve();
    expect(first.error).toBe(SUPERSEDED_MESSAGE);
    expect(second.error).toBeUndefined();
    ports[0]!.reply({ error: "wasm failed" });
    await Promise.resolve();
    expect(second.error).toBe("wasm failed");
    const third = outcome(layouts.layout("c"));
    ports[0]!.reply({ error: "wasm failed" });
    await Promise.resolve();
    expect(third.error).toBe("wasm failed");
    expect(ports).toHaveLength(1);
  });

  it("times out on a ready worker, terminates it and recreates it lazily", async () => {
    const layouts = client(5000);
    const slow = outcome(layouts.layout("dense"));
    ports[0]!.ready();
    vi.advanceTimersByTime(4999);
    expect(ports[0]!.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    expect(slow.error).toBe(LAYOUT_TIMEOUT_MESSAGE);
    expect(ports[0]!.terminated).toBe(true);
    const next = outcome(layouts.layout("small"));
    expect(ports).toHaveLength(2);
    expect(ports[1]!.sent).toEqual(["small"]);
    ports[1]!.reply({ output: "S" });
    await Promise.resolve();
    expect(next.value).toBe("S");
    vi.advanceTimersByTime(10000);
    expect(ports[1]!.terminated).toBe(false);
  });

  it("recovers from a crashed worker", async () => {
    const layouts = client();
    const crashed = outcome(layouts.layout("a"));
    ports[0]!.crash();
    await Promise.resolve();
    expect(crashed.error).toBe("Graphviz stopped unexpectedly.");
    expect(ports[0]!.terminated).toBe(true);
    const retried = outcome(layouts.layout("a"));
    expect(ports).toHaveLength(2);
    ports[1]!.reply({ output: "A" });
    await Promise.resolve();
    expect(retried.value).toBe("A");
  });

  it("reports a worker that cannot start", async () => {
    const layouts = createLayoutClient(() => {
      throw new Error("blocked by CSP");
    });
    await expect(layouts.layout("a")).rejects.toThrow("blocked by CSP");
  });

  it("replaces a warmed worker that failed to load", async () => {
    const layouts = client();
    layouts.warm();
    ports[0]!.crash();
    expect(ports[0]!.terminated).toBe(true);
    const job = outcome(layouts.layout("a"));
    expect(ports[1]!.sent).toEqual(["a"]);
    ports[1]!.reply({ output: "A" });
    await Promise.resolve();
    expect(job.value).toBe("A");
  });
});
