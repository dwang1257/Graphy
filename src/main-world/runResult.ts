import { capTraceText } from "../core/traceWire.js";
import { MAX_STDOUT_CASES, MAX_STDOUT_LENGTH, type Snapshot } from "../shared/protocol.js";

export function extractRunOutput(body: Record<string, unknown> | null): Pick<Snapshot, "stdout" | "stdoutByCase"> {
  const stdoutByCase = extractRunStdoutByCase(body);
  if (stdoutByCase !== undefined) return { stdoutByCase };
  const stdout = extractRunStdout(body);
  return stdout === undefined ? {} : { stdout };
}

export function extractRunStdout(body: Record<string, unknown> | null): string | undefined {
  if (!body) return undefined;
  const text = asLines(body.code_output) ?? asLines(body.std_output_list) ?? nonEmptyText(body.std_output);
  return text === undefined ? undefined : capTraceText(text, MAX_STDOUT_LENGTH);
}

export function extractRunStdoutByCase(
  body: Record<string, unknown> | null,
): string[] | undefined {
  if (!body) return undefined;
  const list = body.std_output_list;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_STDOUT_CASES) return undefined;
  if (!list.every((entry): entry is string => typeof entry === "string")) return undefined;
  return list.map((entry) => capTraceText(entry, MAX_STDOUT_LENGTH));
}

function nonEmptyText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asLines(value: unknown): string | undefined {
  if (!Array.isArray(value)) return nonEmptyText(value);
  if (value.length === 0 || value.length > MAX_STDOUT_CASES) return undefined;
  if (!value.every((entry): entry is string => typeof entry === "string")) return undefined;
  return value.join("\n");
}
