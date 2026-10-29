export const LAYOUT_TIMEOUT_MS = 5000;
export const PREEMPT_AFTER_MS = 150;
export const WORKER_IDLE_MS = 60000;
export const LAYOUT_TIMEOUT_MESSAGE = "This graph took too long to lay out.";
export const SUPERSEDED_MESSAGE = "A newer layout replaced this one.";
export const CRASH_MESSAGE = "Graphviz stopped unexpectedly.";

export type LayoutFormat = "svg" | "json";
export interface LayoutRequest {
  dot: string;
  format: LayoutFormat;
}
export type LayoutReply = { output: string } | { error: string };
export type WorkerMessage = LayoutReply | { ready: true };

export interface LayoutPort {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: LayoutRequest): void;
  terminate(): void;
}

interface Job {
  request: LayoutRequest;
  resolve: (output: string) => void;
  reject: (cause: Error) => void;
}

export interface LayoutClient {
  layout(dot: string, format?: LayoutFormat): Promise<string>;
  warm(): void;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function createLayoutClient(
  spawn: () => LayoutPort,
  timeoutMs = LAYOUT_TIMEOUT_MS,
  preemptAfterMs = PREEMPT_AFTER_MS,
  idleMs = WORKER_IDLE_MS,
): LayoutClient {
  let port: LayoutPort | null = null;
  let ready = false;
  let running: Job | null = null;
  let pending: Job | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let patience: ReturnType<typeof setTimeout> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let overdue = false;

  const connect = (): LayoutPort => {
    if (port) return port;
    const next = spawn();
    ready = false;
    next.onmessage = (event) => {
      if (port !== next) return;
      const message = event.data;
      if ("ready" in message) {
        ready = true;
        if (running) arm();
      } else settle(message);
    };
    next.onerror = (event) => {
      event.preventDefault();
      if (port === next) fail(CRASH_MESSAGE);
    };
    port = next;
    return next;
  };

  const disarm = (): void => {
    clearTimeout(timer);
    clearTimeout(patience);
    overdue = false;
  };

  const arm = (): void => {
    disarm();
    timer = setTimeout(() => fail(LAYOUT_TIMEOUT_MESSAGE), timeoutMs);
    patience = setTimeout(() => {
      overdue = true;
    }, preemptAfterMs);
  };

  const take = (): Job | null => {
    const job = running;
    running = null;
    disarm();
    return job;
  };

  const settle = (reply: LayoutReply): void => {
    const job = take();
    if ("output" in reply) job?.resolve(reply.output);
    else job?.reject(new Error(reply.error));
    pump();
  };

  const fail = (error: string): void => {
    port?.terminate();
    port = null;
    ready = false;
    take()?.reject(new Error(error));
    pump();
  };

  const rest = (): void => {
    clearTimeout(idleTimer);
    if (!port || running || pending) return;
    idleTimer = setTimeout(() => {
      port?.terminate();
      port = null;
      ready = false;
    }, idleMs);
  };

  const pump = (): void => {
    if (running) return;
    if (!pending) {
      rest();
      return;
    }
    clearTimeout(idleTimer);
    running = pending;
    pending = null;
    try {
      connect().postMessage(running.request);
      if (ready) arm();
    } catch (cause) {
      fail(messageOf(cause));
    }
  };

  return {
    layout(dot, format = "svg") {
      return new Promise((resolve, reject) => {
        pending?.reject(new Error(SUPERSEDED_MESSAGE));
        pending = { request: { dot, format }, resolve, reject };
        if (overdue) fail(SUPERSEDED_MESSAGE);
        else pump();
      });
    },
    warm() {
      connect();
      rest();
    },
  };
}

const client = createLayoutClient(() => new Worker(new URL("./graphviz.worker.ts", import.meta.url), { type: "module" }));

export function layout(dot: string, format: LayoutFormat = "svg"): Promise<string> {
  return client.layout(dot, format);
}

export function preload(): void {
  client.warm();
}
