import { describe, expect, it } from "vitest";

import { isRandomList, parseRandomList } from "./randomList.js";

describe("isRandomList", () => {
  it("accepts value and in-range index or null pairs", () => {
    expect(isRandomList([[7, null], [13, 0], [11, 4], [10, 2], [1, 0]])).toBe(true);
    expect(isRandomList([[1, 1], [2, 1]])).toBe(true);
    expect(isRandomList([])).toBe(true);
  });

  it("rejects out-of-range, fractional and malformed pairs", () => {
    expect(isRandomList([[1, 2], [2, 1]])).toBe(false);
    expect(isRandomList([[1, -1]])).toBe(false);
    expect(isRandomList([[1, 0.5]])).toBe(false);
    expect(isRandomList([[1, 0, 0]])).toBe(false);
    expect(isRandomList([[null, 0]])).toBe(false);
    expect(isRandomList([[[1], 0]])).toBe(false);
    expect(isRandomList([1, 2])).toBe(false);
    expect(isRandomList(null)).toBe(false);
  });
});

describe("parseRandomList", () => {
  it("chains next links in order and points random links at indexes", () => {
    const model = parseRandomList([[7, null], [13, 0], [11, 2]], "head", "a");
    expect(model.kind).toBe("random-list");
    expect(model.nodes).toEqual([
      { id: "a0", label: "7", role: "root" },
      { id: "a1", label: "13", role: "normal" },
      { id: "a2", label: "11", role: "normal" },
    ]);
    expect(model.links).toEqual({
      a0: { next: "a1" },
      a1: { next: "a2", random: "a0" },
      a2: { random: "a2" },
    });
  });

  it("draws an empty list for empty and null values", () => {
    expect(parseRandomList([], "head", "a").nodes).toEqual([]);
    expect(parseRandomList(null, "head", "a").nodes).toEqual([]);
  });
});
