import { Graphviz } from "@hpcc-js/wasm-graphviz";

import type { LayoutRequest, WorkerMessage } from "./graphviz.js";

const engine = Graphviz.load();

function send(message: WorkerMessage): void {
  postMessage(message);
}

engine.then(() => send({ ready: true }), () => undefined);

addEventListener("message", (event: MessageEvent<LayoutRequest>) => {
  engine.then(
    (graphviz) => send({ output: graphviz.layout(event.data.dot, event.data.format, "dot") }),
  ).catch((cause: unknown) => send({ error: cause instanceof Error ? cause.message : String(cause) }));
});
