import type { JSX } from "preact";

import { customErrorId } from "./CustomInput.js";

export interface PlaceholderProps {
  captureError: string | undefined;
  emptyCopy: string;
  error: string | null;
  emptyStage: boolean;
  failures: string[];
}

export function placeholderMessages(props: PlaceholderProps): { messages: string[]; error: boolean; failures: boolean } {
  if (props.captureError) return { messages: [props.captureError], error: true, failures: false };
  if (props.emptyStage) return { messages: [props.emptyCopy], error: false, failures: false };
  if (props.failures.length > 0) return { messages: props.failures, error: true, failures: true };
  return { messages: ["This input does not look like a graph structure."], error: false, failures: false };
}

const LAYOUT_FAILED = "Layout failed. Graphviz could not lay this out.";

export function announce(props: PlaceholderProps): string {
  return props.error ? LAYOUT_FAILED : placeholderMessages(props).messages.join(" ");
}

export function Placeholder(props: PlaceholderProps): JSX.Element {
  if (props.error) {
    return (
      <div class="placeholder error">
        <p>{LAYOUT_FAILED}</p>
        <code>{props.error}</code>
      </div>
    );
  }

  const { messages, error, failures } = placeholderMessages(props);
  return (
    <div class={error ? "placeholder error" : "placeholder"}>
      {messages.map((message, i) => (
        <p key={message} id={failures ? customErrorId(i) : undefined}>{message}</p>
      ))}
    </div>
  );
}
