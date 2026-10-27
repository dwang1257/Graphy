export const LAYOUT_TIMEOUT_MS = 5000;
export const LAYOUT_TIMEOUT_MESSAGE = "This graph took too long to lay out.";
export const SUPERSEDED_MESSAGE = "A newer layout replaced this one.";

export type LayoutFormat = "svg" | "json";
export type LayoutRequest = { dot: string; format: LayoutFormat };
export type LayoutReply = { output: string } | { error: string };
export type WorkerMessage = LayoutReply | { ready: true };

export interface LayoutPort {
  onmessage: ((event: MessageEvent<WorkerMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: LayoutRequest): void;
  terminate(): void;
}

interface Job {
  resolve: (output: string) => void;
  reject: (cause: Error) => void;
}

export interface LayoutClient {
  layout(dot: string, format?: LayoutFormat): Promise<string>;
  warm(): void;
}

export function createLayoutClient(spawn: () => LayoutPort, timeoutMs = LAYOUT_TIMEOUT_MS): LayoutClient {
  let port: LayoutPort | null = null;
  let ready = false;
  let stale = 0;
  let running: Job | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = (): LayoutPort => {
    if (port) return port;
    const next = spawn();
    ready = false;
    stale = 0;
    next.onmessage = (event) => {
      if (port !== next) return;
      const message = event.data;
      if ("ready" in message) {
        ready = true;
        if (running) arm();
      } else if (stale > 0) stale -= 1;
      else finish(message);
    };
    next.onerror = (event) => {
      event.preventDefault();
      if (port === next) abandon("Graphviz stopped unexpectedly.");
    };
    port = next;
    return next;
  };

  const finish = (reply: LayoutReply): void => {
    const job = running;
    clearTimeout(timer);
    running = null;
    if (!job) return;
    if ("output" in reply) job.resolve(reply.output);
    else job.reject(new Error(reply.error));
  };

  const abandon = (error: string): void => {
    port?.terminate();
    port = null;
    finish({ error });
  };

  const arm = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => abandon(LAYOUT_TIMEOUT_MESSAGE), timeoutMs);
  };

  const supersede = (): void => {
    if (ready) {
      abandon(SUPERSEDED_MESSAGE);
      return;
    }
    stale += 1;
    finish({ error: SUPERSEDED_MESSAGE });
  };

  return {
    layout(dot, format = "svg") {
      if (running) supersede();
      return new Promise((resolve, reject) => {
        running = { resolve, reject };
        try {
          connect().postMessage({ dot, format });
          if (ready) arm();
        } catch (cause) {
          abandon(cause instanceof Error ? cause.message : String(cause));
        }
      });
    },
    warm() {
      connect();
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
