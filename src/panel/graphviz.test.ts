import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createLayoutClient,
  CRASH_MESSAGE,
  LAYOUT_TIMEOUT_MESSAGE,
  PREEMPT_AFTER_MS,
  SUPERSEDED_MESSAGE,
  type LayoutPort,
  type LayoutReply,
  type LayoutRequest,
  WORKER_IDLE_MS,
  type WorkerMessage,
} from "./graphviz.js";

class FakePort implements LayoutPort {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  requests: LayoutRequest[] = [];
  terminated = false;

  get sent(): string[] {
    return this.requests.map((request) => request.dot);
  }

  postMessage(request: LayoutRequest): void {
    this.requests.push(request);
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

function client(timeoutMs = 5000, preemptAfterMs = PREEMPT_AFTER_MS) {
  return createLayoutClient(
    () => {
      const port = new FakePort();
      ports.push(port);
      return port;
    },
    timeoutMs,
    preemptAfterMs,
  );
}

function port(index: number): FakePort {
  const found = ports[index];
  if (!found) throw new Error(`port ${index} was never spawned`);
  return found;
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

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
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
    expect(port(0).requests).toEqual([{ dot: "a", format: "svg" }]);
    port(0).reply({ output: "<svg a>" });
    await expect(first).resolves.toBe("<svg a>");
    const second = outcome(layouts.layout("b"));
    expect(port(0).sent).toEqual(["a", "b"]);
    port(0).reply({ error: "syntax error" });
    await flush();
    expect(second.error).toBe("syntax error");
    expect(ports).toHaveLength(1);
  });

  it("passes the requested output format to the worker", async () => {
    const layouts = client();
    const json = outcome(layouts.layout("a", "json"));
    expect(port(0).requests).toEqual([{ dot: "a", format: "json" }]);
    port(0).reply({ output: "{}" });
    await flush();
    expect(json.value).toBe("{}");
  });

  it("warms the worker before the first layout", () => {
    const layouts = client();
    layouts.warm();
    layouts.warm();
    expect(ports).toHaveLength(1);
    expect(port(0).sent).toEqual([]);
  });

  it("lets the running layout finish and keeps only the latest queued layout", async () => {
    const layouts = client();
    const running = outcome(layouts.layout("dense"));
    port(0).ready();
    const stale = outcome(layouts.layout("b"));
    const staler = outcome(layouts.layout("c"));
    const latest = outcome(layouts.layout("small"));
    await flush();
    expect(stale.error).toBe(SUPERSEDED_MESSAGE);
    expect(staler.error).toBe(SUPERSEDED_MESSAGE);
    expect(running.error).toBeUndefined();
    expect(port(0).sent).toEqual(["dense"]);
    port(0).reply({ output: "DENSE" });
    await flush();
    expect(running.value).toBe("DENSE");
    expect(port(0).sent).toEqual(["dense", "small"]);
    expect(latest.value).toBeUndefined();
    port(0).reply({ output: "S" });
    await flush();
    expect(latest.value).toBe("S");
    expect(ports).toHaveLength(1);
    expect(port(0).terminated).toBe(false);
  });

  it("queues behind a loading worker without restarting it", async () => {
    const layouts = client();
    const first = outcome(layouts.layout("a"));
    const skipped = outcome(layouts.layout("b"));
    const latest = outcome(layouts.layout("c"));
    await flush();
    expect(skipped.error).toBe(SUPERSEDED_MESSAGE);
    expect(port(0).sent).toEqual(["a"]);
    port(0).ready();
    port(0).reply({ output: "A" });
    await flush();
    expect(first.value).toBe("A");
    expect(port(0).sent).toEqual(["a", "c"]);
    port(0).reply({ output: "C" });
    await flush();
    expect(latest.value).toBe("C");
    expect(ports).toHaveLength(1);
  });

  it("preempts a layout that has run past the threshold and starts the latest on a fresh worker", async () => {
    const layouts = client(5000, 150);
    const dense = outcome(layouts.layout("dense"));
    port(0).ready();
    vi.advanceTimersByTime(150);
    const latest = outcome(layouts.layout("small"));
    await flush();
    expect(dense.error).toBe(SUPERSEDED_MESSAGE);
    expect(port(0).terminated).toBe(true);
    expect(port(1).sent).toEqual(["small"]);
    port(0).reply({ output: "DENSE" });
    await flush();
    expect(latest.value).toBeUndefined();
    port(1).ready();
    port(1).reply({ output: "S" });
    await flush();
    expect(latest.value).toBe("S");
    vi.advanceTimersByTime(10000);
    expect(port(1).terminated).toBe(false);
  });

  it("lets a layout below the threshold finish", async () => {
    const layouts = client(5000, 150);
    const quick = outcome(layouts.layout("a"));
    port(0).ready();
    vi.advanceTimersByTime(149);
    const next = outcome(layouts.layout("b"));
    await flush();
    expect(quick.error).toBeUndefined();
    expect(port(0).terminated).toBe(false);
    expect(port(0).sent).toEqual(["a"]);
    port(0).reply({ output: "A" });
    await flush();
    expect(quick.value).toBe("A");
    expect(port(0).sent).toEqual(["a", "b"]);
    port(0).reply({ output: "B" });
    await flush();
    expect(next.value).toBe("B");
    expect(ports).toHaveLength(1);
  });

  it("counts layout age only once the engine is ready", async () => {
    const layouts = client(5000, 150);
    const first = outcome(layouts.layout("a"));
    vi.advanceTimersByTime(10000);
    const skipped = outcome(layouts.layout("b"));
    await flush();
    expect(first.error).toBeUndefined();
    expect(port(0).terminated).toBe(false);
    port(0).ready();
    vi.advanceTimersByTime(149);
    const kept = outcome(layouts.layout("c"));
    await flush();
    expect(skipped.error).toBe(SUPERSEDED_MESSAGE);
    expect(first.error).toBeUndefined();
    vi.advanceTimersByTime(1);
    const latest = outcome(layouts.layout("d"));
    await flush();
    expect(first.error).toBe(SUPERSEDED_MESSAGE);
    expect(kept.error).toBe(SUPERSEDED_MESSAGE);
    expect(port(0).terminated).toBe(true);
    expect(port(1).sent).toEqual(["d"]);
    port(1).reply({ output: "D" });
    await flush();
    expect(latest.value).toBe("D");
  });

  it("supersedes the queued layout when it preempts the running one", async () => {
    const layouts = client(5000, 150);
    const dense = outcome(layouts.layout("dense"));
    port(0).ready();
    vi.advanceTimersByTime(100);
    const queued = outcome(layouts.layout("b"));
    vi.advanceTimersByTime(100);
    const latest = outcome(layouts.layout("c"));
    await flush();
    expect(queued.error).toBe(SUPERSEDED_MESSAGE);
    expect(dense.error).toBe(SUPERSEDED_MESSAGE);
    expect(port(0).sent).toEqual(["dense"]);
    expect(port(1).sent).toEqual(["c"]);
    port(1).reply({ output: "C" });
    await flush();
    expect(latest.value).toBe("C");
  });

  it("measures each layout's age from its own start", async () => {
    const layouts = client(5000, 150);
    layouts.warm();
    port(0).ready();
    const first = outcome(layouts.layout("a"));
    const second = outcome(layouts.layout("b"));
    vi.advanceTimersByTime(140);
    port(0).reply({ output: "A" });
    vi.advanceTimersByTime(20);
    const third = outcome(layouts.layout("c"));
    await flush();
    expect(first.value).toBe("A");
    expect(second.error).toBeUndefined();
    expect(port(0).terminated).toBe(false);
    port(0).reply({ output: "B" });
    port(0).reply({ output: "C" });
    await flush();
    expect(second.value).toBe("B");
    expect(third.value).toBe("C");
  });

  it("does not time out while the worker loads the engine", async () => {
    const layouts = client(5000);
    const job = outcome(layouts.layout("a"));
    vi.advanceTimersByTime(60000);
    await flush();
    expect(job.error).toBeUndefined();
    expect(port(0).terminated).toBe(false);
    port(0).ready();
    vi.advanceTimersByTime(4999);
    port(0).reply({ output: "A" });
    await flush();
    expect(job.value).toBe("A");
    vi.advanceTimersByTime(10000);
    expect(port(0).terminated).toBe(false);
  });

  it("gives every layout its own timeout", async () => {
    const layouts = client(5000);
    layouts.warm();
    port(0).ready();
    const first = outcome(layouts.layout("a"));
    const second = outcome(layouts.layout("b"));
    vi.advanceTimersByTime(4000);
    port(0).reply({ output: "A" });
    vi.advanceTimersByTime(4000);
    await flush();
    expect(first.value).toBe("A");
    expect(second.error).toBeUndefined();
    expect(port(0).terminated).toBe(false);
    vi.advanceTimersByTime(1000);
    await flush();
    expect(second.error).toBe(LAYOUT_TIMEOUT_MESSAGE);
    expect(port(0).terminated).toBe(true);
  });

  it("rejects layouts when the engine fails to load", async () => {
    const layouts = client();
    const first = outcome(layouts.layout("a"));
    const second = outcome(layouts.layout("b"));
    port(0).reply({ error: "wasm failed" });
    await flush();
    expect(first.error).toBe("wasm failed");
    expect(port(0).sent).toEqual(["a", "b"]);
    port(0).reply({ error: "wasm failed" });
    await flush();
    expect(second.error).toBe("wasm failed");
    expect(ports).toHaveLength(1);
  });

  it("times out on a ready worker, terminates it and recreates it lazily", async () => {
    const layouts = client(5000);
    const slow = outcome(layouts.layout("dense"));
    port(0).ready();
    vi.advanceTimersByTime(4999);
    expect(port(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);
    await flush();
    expect(slow.error).toBe(LAYOUT_TIMEOUT_MESSAGE);
    expect(port(0).terminated).toBe(true);
    expect(ports).toHaveLength(1);
    const next = outcome(layouts.layout("small"));
    expect(ports).toHaveLength(2);
    expect(port(1).sent).toEqual(["small"]);
    port(1).reply({ output: "S" });
    await flush();
    expect(next.value).toBe("S");
    vi.advanceTimersByTime(10000);
    expect(port(1).terminated).toBe(false);
  });

  it("moves the queued layout to a fresh worker when the running one times out", async () => {
    const layouts = client(5000);
    const slow = outcome(layouts.layout("dense"));
    port(0).ready();
    const queued = outcome(layouts.layout("small"));
    vi.advanceTimersByTime(5000);
    await flush();
    expect(slow.error).toBe(LAYOUT_TIMEOUT_MESSAGE);
    expect(queued.error).toBeUndefined();
    expect(port(0).terminated).toBe(true);
    expect(port(1).sent).toEqual(["small"]);
    port(0).reply({ output: "DENSE" });
    vi.advanceTimersByTime(60000);
    await flush();
    expect(queued.error).toBeUndefined();
    port(1).ready();
    port(1).reply({ output: "S" });
    await flush();
    expect(queued.value).toBe("S");
    expect(ports).toHaveLength(2);
  });

  it("recovers from a crashed worker and runs the queued layout on a new one", async () => {
    const layouts = client();
    const crashed = outcome(layouts.layout("a"));
    const queued = outcome(layouts.layout("b"));
    port(0).crash();
    await flush();
    expect(crashed.error).toBe(CRASH_MESSAGE);
    expect(port(0).terminated).toBe(true);
    expect(port(1).sent).toEqual(["b"]);
    port(1).reply({ output: "B" });
    await flush();
    expect(queued.value).toBe("B");
    const retried = outcome(layouts.layout("a"));
    expect(ports).toHaveLength(2);
    port(1).reply({ output: "A" });
    await flush();
    expect(retried.value).toBe("A");
  });

  it("ignores messages and errors from a worker it already replaced", async () => {
    const layouts = client(5000);
    const slow = outcome(layouts.layout("dense"));
    port(0).ready();
    vi.advanceTimersByTime(5000);
    const next = outcome(layouts.layout("small"));
    port(0).reply({ output: "DENSE" });
    port(0).crash();
    await flush();
    expect(slow.error).toBe(LAYOUT_TIMEOUT_MESSAGE);
    expect(next.value).toBeUndefined();
    expect(next.error).toBeUndefined();
    expect(port(1).terminated).toBe(false);
    port(1).reply({ output: "S" });
    await flush();
    expect(next.value).toBe("S");
  });

  it("reports a worker that cannot start and retries on the next layout", async () => {
    let attempts = 0;
    const layouts = createLayoutClient(() => {
      attempts += 1;
      if (attempts === 1) throw new Error("blocked by CSP");
      const created = new FakePort();
      ports.push(created);
      return created;
    });
    await expect(layouts.layout("a")).rejects.toThrow("blocked by CSP");
    const retried = outcome(layouts.layout("b"));
    expect(port(0).sent).toEqual(["b"]);
    port(0).reply({ output: "B" });
    await flush();
    expect(retried.value).toBe("B");
  });

  it("replaces a warmed worker that failed to load", async () => {
    const layouts = client();
    layouts.warm();
    port(0).crash();
    expect(port(0).terminated).toBe(true);
    const job = outcome(layouts.layout("a"));
    expect(port(1).sent).toEqual(["a"]);
    port(1).reply({ output: "A" });
    await flush();
    expect(job.value).toBe("A");
  });

  it("shuts an idle worker down and respawns it for the next layout", async () => {
    const layouts = client();
    const first = outcome(layouts.layout("a"));
    port(0).ready();
    port(0).reply({ output: "A" });
    await flush();
    expect(first.value).toBe("A");
    vi.advanceTimersByTime(WORKER_IDLE_MS - 1);
    expect(port(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(port(0).terminated).toBe(true);
    const next = outcome(layouts.layout("b", "json"));
    expect(ports).toHaveLength(2);
    expect(port(1).requests).toEqual([{ dot: "b", format: "json" }]);
    port(0).reply({ output: "late" });
    port(0).crash();
    port(1).ready();
    port(1).reply({ output: "B" });
    await flush();
    expect(next.value).toBe("B");
  });

  it("restarts the idle countdown with every layout", async () => {
    const layouts = client();
    layouts.warm();
    port(0).ready();
    vi.advanceTimersByTime(WORKER_IDLE_MS - 1);
    const job = outcome(layouts.layout("a"));
    vi.advanceTimersByTime(1000);
    port(0).reply({ output: "A" });
    await flush();
    expect(job.value).toBe("A");
    vi.advanceTimersByTime(WORKER_IDLE_MS - 1);
    expect(port(0).terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(port(0).terminated).toBe(true);
    expect(ports).toHaveLength(1);
  });

  it("never shuts the worker down while a layout runs or waits in the queue", async () => {
    const layouts = client(WORKER_IDLE_MS * 4);
    layouts.warm();
    vi.advanceTimersByTime(WORKER_IDLE_MS - 1);
    const dense = outcome(layouts.layout("dense"));
    const latest = outcome(layouts.layout("small"));
    vi.advanceTimersByTime(WORKER_IDLE_MS * 2);
    port(0).ready();
    vi.advanceTimersByTime(WORKER_IDLE_MS * 2);
    expect(port(0).terminated).toBe(false);
    port(0).reply({ output: "DENSE" });
    await flush();
    expect(dense.value).toBe("DENSE");
    vi.advanceTimersByTime(WORKER_IDLE_MS * 2);
    expect(port(0).terminated).toBe(false);
    port(0).reply({ output: "S" });
    await flush();
    expect(latest.value).toBe("S");
    expect(ports).toHaveLength(1);
    vi.advanceTimersByTime(WORKER_IDLE_MS);
    expect(port(0).terminated).toBe(true);
  });

  it("starts the idle countdown after a failed layout leaves the worker running", async () => {
    const layouts = client();
    const job = outcome(layouts.layout("a"));
    port(0).ready();
    port(0).reply({ error: "syntax error" });
    await flush();
    expect(job.error).toBe("syntax error");
    vi.advanceTimersByTime(WORKER_IDLE_MS);
    expect(port(0).terminated).toBe(true);
  });

  it("does not restart a worker that crashed while idle until the next layout", () => {
    const layouts = client();
    layouts.warm();
    port(0).crash();
    vi.advanceTimersByTime(WORKER_IDLE_MS * 2);
    expect(ports).toHaveLength(1);
  });

  it("shuts down a warmed worker that never received a layout", () => {
    const layouts = client();
    layouts.warm();
    vi.advanceTimersByTime(WORKER_IDLE_MS);
    expect(port(0).terminated).toBe(true);
    layouts.warm();
    expect(ports).toHaveLength(2);
    expect(port(1).terminated).toBe(false);
  });
});
