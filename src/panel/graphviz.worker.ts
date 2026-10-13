import { Graphviz } from "@hpcc-js/wasm-graphviz";

import type { WorkerMessage } from "./graphviz.js";

const engine = Graphviz.load();

function send(message: WorkerMessage): void {
  postMessage(message);
}

engine.then(() => send({ ready: true }), () => undefined);

addEventListener("message", (event: MessageEvent<string>) => {
  engine.then(
    (graphviz) => send({ svg: graphviz.layout(event.data, "svg", "dot") }),
  ).catch((cause: unknown) => send({ error: cause instanceof Error ? cause.message : String(cause) }));
});
