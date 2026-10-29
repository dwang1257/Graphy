import { describe, expect, it } from "vitest";

import { MAX_STDOUT_CASES, MAX_STDOUT_LENGTH } from "../shared/protocol.js";
import { extractRunOutput, extractRunStdout, extractRunStdoutByCase } from "./runResult.js";

describe("run stdout extraction", () => {
  it("cuts off oversized stdout strings", () => {
    expect(extractRunStdout({ std_output: "x".repeat(MAX_STDOUT_LENGTH + 1) })).toHaveLength(MAX_STDOUT_LENGTH - 2);
  });

  it("bounds joined stdout lines including separators", () => {
    const half = "x".repeat(MAX_STDOUT_LENGTH / 2);
    expect(extractRunStdout({ code_output: [half, half.slice(1)] })).toHaveLength(MAX_STDOUT_LENGTH);
    expect(extractRunStdout({ code_output: [half, half] })?.length).toBeLessThanOrEqual(MAX_STDOUT_LENGTH);
  });

  it("keeps an oversized joined trace cut off at a step boundary", () => {
    const big = `\u{E000}1 ${"@p=1 ".repeat(MAX_STDOUT_LENGTH / 4)}`;
    const text = extractRunStdout({ code_output: [`\u{E000}0 @p=0`, big] });
    expect(text?.length).toBeLessThanOrEqual(MAX_STDOUT_LENGTH);
    expect(text?.startsWith(`\u{E000}0 @p=0\n\u{E000}1 @p=1`)).toBe(true);
    expect(text?.endsWith(" @p=1 ~")).toBe(true);
  });

  it("rejects oversized stdout case arrays", () => {
    expect(extractRunStdoutByCase({
      std_output_list: Array.from({ length: MAX_STDOUT_CASES + 1 }, () => "ok"),
    })).toBeUndefined();
  });

  it("cuts off only the stdout case that is too large", () => {
    const big = `\u{E000}0 ${"@p=1 ".repeat(MAX_STDOUT_LENGTH / 4)}`;
    const cases = extractRunStdoutByCase({ std_output_list: ["ok", big] });
    expect(cases?.[0]).toBe("ok");
    expect(cases?.[1]?.length).toBeLessThanOrEqual(MAX_STDOUT_LENGTH);
    expect(cases?.[1]?.endsWith(" @p=1 ~")).toBe(true);
  });

  it("rejects non-string stdout entries", () => {
    expect(extractRunStdoutByCase({ std_output_list: ["ok", 1] })).toBeUndefined();
  });

  it("sends only the per-case stdout when LeetCode lists one", () => {
    expect(extractRunOutput({ code_output: ["a", "b"], std_output_list: ["a\n", "b\n"] })).toEqual({ stdoutByCase: ["a\n", "b\n"] });
  });

  it("falls back to joined stdout without a usable per-case list", () => {
    expect(extractRunOutput({ code_output: ["a", "b"] })).toEqual({ stdout: "a\nb" });
    expect(extractRunOutput({ code_output: ["a"], std_output_list: ["a", 1] })).toEqual({ stdout: "a" });
    expect(extractRunOutput({ std_output: "" })).toEqual({});
    expect(extractRunOutput(null)).toEqual({});
  });
});
