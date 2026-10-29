import { describe, expect, it } from "vitest";

import { capTraceText, PYTHON_SENTINEL, stripCheckBody, TRACE_SENTINEL, traceLines } from "./traceWire.js";

const S = TRACE_SENTINEL;

describe("trace sentinel", () => {
  it("is a private-use character with an ASCII Python escape", () => {
    expect(S).toBe("\u{E000}");
    expect(PYTHON_SENTINEL).toBe("\\ue000");
  });
});

describe("traceLines", () => {
  it("returns each trace from the sentinel to the end of its line", () => {
    expect(traceLines(`user\n${S}0 1\r\ndone${S}1 2\nplain`)).toEqual([`${S}0 1`, `${S}1 2`]);
    expect(traceLines("plain")).toEqual([]);
  });

  it("ignores user output that contains the sentinel", () => {
    expect(traceLines(`x${S}y weird\n${S}0 1`)).toEqual([`${S}0 1`]);
    expect(traceLines(`x${S}y${S}0 1`)).toEqual([`${S}0 1`]);
    expect(traceLines(`${S}\n${S}x 1\n${S}`)).toEqual([]);
  });
});

describe("stripCheckBody", () => {
  it("returns null when nothing changes", () => {
    expect(stripCheckBody({ state: "SUCCESS", code_output: ["a"], std_output_list: ["x"], std_output: "y" })).toBeNull();
    expect(stripCheckBody({ state: "SUCCESS" })).toBeNull();
  });

  it("drops trace entries from code_output arrays and strips the other fields", () => {
    const body = {
      state: "SUCCESS",
      code_output: ["one", `${S}0 1`, "", `${S}1 2`],
      std_output_list: [`one\n${S}0 1\n`, `${S}1 2\n`, "plain"],
      std_output: `one\n${S}0 1\n`,
      expected_output: `${S}untouched`,
    };
    expect(stripCheckBody(body)).toEqual({
      state: "SUCCESS",
      code_output: ["one", ""],
      std_output_list: ["one\n", "", "plain"],
      std_output: "one\n",
      expected_output: `${S}untouched`,
    });
    expect(body.code_output).toHaveLength(4);
  });

  it("keeps user text printed before the trace on the same line", () => {
    expect(stripCheckBody({
      code_output: [`done${S}0 1`],
      std_output_list: [`a\ndone${S}0 1\n`],
      std_output: `done${S}0 1\nafter`,
    })).toEqual({ code_output: ["done"], std_output_list: ["a\ndone"], std_output: "doneafter" });
  });

  it("keeps user output that contains the sentinel", () => {
    expect(stripCheckBody({
      code_output: [`x${S}y weird`, `${S}0 1`],
      std_output_list: [`x${S}y weird\n${S}0 1\n`],
      std_output: `x${S}y${S}0 1\nafter`,
    })).toEqual({ code_output: [`x${S}y weird`], std_output_list: [`x${S}y weird\n`], std_output: `x${S}yafter` });
    expect(stripCheckBody({ std_output: `a${S}b\n` })).toBeNull();
  });

  it("returns null for sentinel text, non-string entries, and other field types that hold no trace", () => {
    expect(stripCheckBody({
      code_output: [`x${S}y`, 1, null, ""],
      std_output_list: [`${S}x`, { a: 1 }],
      std_output: ["not", "a string"],
    })).toBeNull();
    expect(stripCheckBody({ code_output: `a${S}b`, std_output_list: "not a list", std_output: 3 })).toBeNull();
  });

  it("changes only the fields that held a trace and keeps key order", () => {
    const list = ["plain"];
    const body = { std_output: `${S}0 1`, state: "SUCCESS", std_output_list: list, code_output: `a${S}0 1` };
    const cleaned = stripCheckBody(body);
    expect(cleaned).toEqual({ std_output: "", state: "SUCCESS", std_output_list: ["plain"], code_output: "a" });
    expect(Object.keys(cleaned ?? {})).toEqual(Object.keys(body));
    expect(cleaned?.std_output_list).toBe(list);
    expect(body.std_output).toBe(`${S}0 1`);
  });

  it("keeps non-string entries in place around stripped ones", () => {
    expect(stripCheckBody({ code_output: [1, `${S}0 1`, null, `k${S}0 2`] })).toEqual({ code_output: [1, null, "k"] });
  });
});

describe("capTraceText", () => {
  it("leaves text within the limit untouched", () => {
    expect(capTraceText(`out\n${S}0 a b`, 100)).toBe(`out\n${S}0 a b`);
  });

  it("cuts an oversized trace line at a step boundary and marks it cut off", () => {
    const capped = capTraceText(`out\n${S}0 @p=1 @p=2 @pointer=3`, 20);
    expect(capped).toBe(`out\n${S}0 @p=1 @p=2 ~`);
    expect(capped.length).toBeLessThanOrEqual(20);
    expect(capTraceText(`${S}0 @pointer=1`, 10)).toBe(`${S}0 ~`);
  });

  it("only shortens output when the cut lands outside a trace line", () => {
    expect(capTraceText(`${S}0 a\nplain output`, 12)).toBe(`${S}0 a\nplain`);
  });
});
