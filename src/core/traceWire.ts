export const TRACE_SENTINEL = "\u{E000}";
export const PYTHON_SENTINEL = "\\ue000";

const TRACE_TAIL = /\u{E000}\d+ [^\u{E000}\n]*(?:\n|$)/gu;
const TRACE_LINE = /\u{E000}\d+ [^\u{E000}]*$/u;

export function traceLines(text: string): string[] {
  return text.split("\n").flatMap((line) => {
    const match = TRACE_LINE.exec(line.replace(/\r$/, ""));
    return match ? [match[0]] : [];
  });
}

function strip(text: string): string | null {
  if (!text.includes(TRACE_SENTINEL)) return null;
  const out = text.replace(TRACE_TAIL, "");
  return out === text ? null : out;
}

function stripList(list: unknown[], dropTraceOnly: boolean): unknown[] | null {
  let changed = false;
  const out: unknown[] = [];
  for (const entry of list) {
    if (typeof entry !== "string") {
      out.push(entry);
      continue;
    }
    const text = strip(entry);
    if (text === null) out.push(entry);
    else if (!dropTraceOnly || text !== "" || !entry.startsWith(TRACE_SENTINEL)) out.push(text);
    changed ||= text !== null;
  }
  return changed ? out : null;
}

export function stripCheckBody(body: Record<string, unknown>): Record<string, unknown> | null {
  const changes: Record<string, unknown> = {};
  const code = body.code_output;
  const codeOutput = typeof code === "string" ? strip(code) : Array.isArray(code) ? stripList(code, true) : null;
  if (codeOutput !== null) changes.code_output = codeOutput;
  const list = Array.isArray(body.std_output_list) ? stripList(body.std_output_list, false) : null;
  if (list !== null) changes.std_output_list = list;
  const text = typeof body.std_output === "string" ? strip(body.std_output) : null;
  if (text !== null) changes.std_output = text;
  return Object.keys(changes).length === 0 ? null : { ...body, ...changes };
}

export function capTraceText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 2);
  const trace = TRACE_LINE.exec(head.slice(head.lastIndexOf("\n") + 1))?.[0];
  if (trace === undefined) return head;
  return `${head.slice(0, head.length - trace.length + trace.lastIndexOf(" "))} ~`;
}
