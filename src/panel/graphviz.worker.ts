import { Graphviz } from "@hpcc-js/wasm-graphviz";

import type { LayoutRequest, WorkerMessage } from "./graphviz.js";

const engine = Graphviz.load();

function send(message: WorkerMessage): void {
  postMessage(message);
}

engine.then(() => send({ ready: true }), () => undefined);

addEventListener("message", (event: MessageEvent<LayoutRequest>) => {
  const { dot, format } = event.data;
  engine.then(
    (graphviz) => send({ output: graphviz.layout(dot, format, "dot") }),
  ).catch((cause: unknown) => send({ error: cause instanceof Error ? cause.message : String(cause) }));
});
