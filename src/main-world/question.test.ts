import { describe, expect, it } from "vitest";

import { MAX_SNAPSHOT_CASES } from "../shared/protocol.js";
import {
  parseEditCache,
  parseExampleCases,
  parseMetaData,
  parseQuestion,
  questionFromGraphql,
  snapshotParams,
  questionFromNextData,
  splitDataInput,
} from "./question.js";

describe("parseMetaData", () => {
  it("returns params and their count for a regular problem", () => {
    expect(parseMetaData(JSON.stringify({
      name: "numIslands",
      params: [{ name: "grid", type: "character[][]", dealloc: false }],
    }))).toEqual({ lineCount: 1, params: [{ name: "grid", type: "character[][]" }] });
  });

  it("marks system design inputs as opaque so no shape is guessed", () => {
    const opaque = { lineCount: 2, params: [{ name: "operations", type: "opaque" }, { name: "arguments", type: "opaque" }] };
    expect(parseMetaData(JSON.stringify({ classname: "MinStack", systemdesign: true }))).toEqual(opaque);
    expect(parseMetaData(JSON.stringify({
      classname: "LRUCache",
      systemdesign: true,
      params: [{ name: "inputs", type: "integer[]" }, { name: "inputs", type: "integer[]" }],
    }))).toEqual(opaque);
  });

  it("marks database, shell and Pandas inputs as opaque", () => {
    expect(parseMetaData(JSON.stringify({ mysql: [], database: true, manual: true }))).toEqual({
      lineCount: null,
      params: [{ name: "input", type: "opaque" }],
    });
    expect(parseMetaData(JSON.stringify({ shell: true, manual: true }))).toEqual({
      lineCount: null,
      params: [{ name: "input", type: "opaque" }],
    });
    expect(parseMetaData(JSON.stringify({
      name: "create_a_dataframe",
      params: [{ name: "student_data", type: "list<list<integer>>" }],
      data: true,
      manual: true,
    }))).toEqual({ lineCount: 1, params: [{ name: "student_data", type: "opaque" }] });
  });

  it("marks manual params when the judge uses a custom node type", () => {
    expect(parseMetaData(JSON.stringify({
      name: "cloneGraph",
      params: [{ name: "edges", type: "integer[][]" }],
      manual: true,
      typescriptCustomType: "class _Node {\n    val: number\n    neighbors: _Node[]\n}",
    }))).toEqual({ lineCount: 1, params: [{ name: "edges", type: "integer[][]" }], manual: true });
  });

  it("flags manual params as N-ary trees when the custom node type has children", () => {
    expect(parseMetaData(JSON.stringify({
      name: "levelOrder",
      params: [{ name: "root", type: "integer" }],
      manual: true,
      typescriptCustomType: "class _Node {\n    val: number\n    children: _Node[]\n}\n",
    }))).toEqual({ lineCount: 1, params: [{ name: "root", type: "integer", nary: true }] });
  });

  it("keeps manual metadata params that describe the testcase lines", () => {
    expect(parseMetaData(JSON.stringify({
      name: "hasCycle",
      params: [{ name: "head", type: "ListNode" }, { name: "pos", type: "integer" }],
      manual: true,
    }))).toEqual({ lineCount: 2, params: [{ name: "head", type: "ListNode" }, { name: "pos", type: "integer" }] });
  });

  it.each([
    ["invalid JSON", "{"],
    ["a non-string", 3],
    ["missing params", JSON.stringify({ name: "x" })],
    ["empty params", JSON.stringify({ params: [] })],
    ["a param without a type", JSON.stringify({ params: [{ name: "x" }] })],
    ["an oversized param name", JSON.stringify({ params: [{ name: "x".repeat(129), type: "integer" }] })],
    ["too many params", JSON.stringify({ params: Array.from({ length: 33 }, (_, i) => ({ name: `p${i}`, type: "integer" })) })],
  ])("rejects %s", (_label, raw) => {
    expect(parseMetaData(raw)).toBeNull();
  });
});

describe("parseExampleCases", () => {
  it("normalizes line endings and surrounding whitespace", () => {
    expect(parseExampleCases(["[1,2] \r\n 3\n", 4, "[5]"])).toEqual(["[1,2]\n3", "[5]"]);
  });

  it("caps the number of cases", () => {
    expect(parseExampleCases(Array.from({ length: MAX_SNAPSHOT_CASES + 5 }, () => "1"))).toHaveLength(MAX_SNAPSHOT_CASES);
  });

  it("returns no cases for a non-array", () => {
    expect(parseExampleCases("[1]")).toEqual([]);
  });
});

describe("parseQuestion", () => {
  it("keeps cases when metadata is unusable", () => {
    expect(parseQuestion({ exampleTestcaseList: ["[1]"], metaData: null })).toEqual({ cases: ["[1]"], lineCount: null });
  });
});

describe("question sources", () => {
  const question = { exampleTestcaseList: ["[1]"], metaData: "{}" };

  it("reads only the questionDetail query for the requested slug from __NEXT_DATA__", () => {
    const nextData = {
      props: {
        pageProps: {
          dehydratedState: {
            queries: [{ queryKey: ["questionDetail", { titleSlug: "two-sum" }], state: { data: { question } } }],
          },
        },
      },
    };
    expect(questionFromNextData(nextData, "two-sum")).toEqual(question);
    expect(questionFromNextData(nextData, "add-two-numbers")).toBeNull();
    expect(questionFromNextData({ props: null }, "two-sum")).toBeNull();
  });

  it("reads the GraphQL question and rejects a missing one", () => {
    expect(questionFromGraphql({ data: { question } })).toEqual(question);
    expect(questionFromGraphql({ data: { question: null } })).toBeNull();
    expect(questionFromGraphql({ errors: [] })).toBeNull();
  });
});

describe("parseEditCache", () => {
  it("joins each case's params and trims them", () => {
    expect(parseEditCache(JSON.stringify([[" [1] ", "2"], ["[3]", "4"]]), 2)).toEqual(["[1]\n2", "[3]\n4"]);
  });

  it("accepts any param count when metadata is unknown", () => {
    expect(parseEditCache(JSON.stringify([["[1]", "2", "3"]]), null)).toEqual(["[1]\n2\n3"]);
  });

  it.each([
    ["missing", null],
    ["a case with a multi-line param", JSON.stringify([["[1]\n2"]])],
    ["an empty case", JSON.stringify([[]])],
    ["too many cases", JSON.stringify(Array.from({ length: MAX_SNAPSHOT_CASES + 1 }, () => ["1"]))],
  ])("rejects %s", (_label, raw) => {
    expect(parseEditCache(raw, null)).toBeNull();
  });
});

describe("splitDataInput", () => {
  it("chunks lines by the parameter count", () => {
    expect(splitDataInput("[1]\n2\n[3]\n4", 2)).toEqual(["[1]\n2", "[3]\n4"]);
  });

  it("tolerates a trailing newline", () => {
    expect(splitDataInput("[1]\n2\n[3]\n4\n", 2)).toEqual(["[1]\n2", "[3]\n4"]);
  });

  it("drops trailing blank lines before chunking single-param cases", () => {
    expect(splitDataInput("1\n2\n", 1)).toEqual(["1", "2"]);
    expect(splitDataInput("1\r\n2\r\n\r\n  \r\n", 1)).toEqual(["1", "2"]);
  });

  it("keeps interior blank lines when the count divides", () => {
    expect(splitDataInput("a\n\nb\nc\n", 2)).toEqual(["a\n", "b\nc"]);
  });

  it("keeps blank params inside a case", () => {
    expect(splitDataInput("[]\n[]\n[1]\n[2]", 2)).toEqual(["[]\n[]", "[1]\n[2]"]);
  });

  it("returns null for blank input", () => {
    expect(splitDataInput("", 2)).toBeNull();
    expect(splitDataInput(" \n ", 1)).toBeNull();
  });

  it("falls back to one case when the count is unknown or does not divide", () => {
    expect(splitDataInput("[1]\n2\n3", 2)).toEqual(["[1]\n2\n3"]);
    expect(splitDataInput("[1]\n2", null)).toEqual(["[1]\n2"]);
  });
});

describe("snapshotParams", () => {
  const PY_1650 = "class Solution:\n    def lowestCommonAncestor(self, p: 'Node', q: 'Node') -> 'Node':\n        ";
  const PY_133 = "class Solution:\n    def cloneGraph(self, node: Optional['Node']) -> Optional['Node']:\n        ";
  const meta1650 = { lineCount: 3, manual: true, params: [{ name: "root", type: "integer[]" }, { name: "p", type: "integer" }, { name: "q", type: "integer" }] };
  const meta133 = { lineCount: 1, manual: true, params: [{ name: "edges", type: "integer[][]" }] };

  it("keeps manual params when the code signature does not cover every testcase line", () => {
    expect(snapshotParams(meta1650, PY_1650, "python3")).toEqual(meta1650.params);
  });

  it("defers to the code signature when it matches the testcase lines", () => {
    expect(snapshotParams(meta133, PY_133, "python3")).toBeUndefined();
    expect(snapshotParams(meta133, "", "python3")).toBeUndefined();
  });

  it("keeps regular params regardless of the code", () => {
    const meta = { lineCount: 1, params: [{ name: "grid", type: "character[][]" }] };
    expect(snapshotParams(meta, PY_133, "python3")).toEqual(meta.params);
  });
});
