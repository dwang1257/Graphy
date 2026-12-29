import { describe, expect, it } from "vitest";

import {
  autoKindLabel,
  structureKindLabel,
  structureKindOptions,
} from "./structureKind.js";

describe("structure kind labels", () => {
  it("labels the auto option with what detection found", () => {
    expect(autoKindLabel([])).toBe("Auto");
    expect(autoKindLabel([undefined, "binary-tree", "binary-tree"])).toBe("Auto (Binary tree)");
    expect(autoKindLabel(["linked-list", undefined, "matrix", "linked-list"])).toBe("Auto (Linked list + Grid)");
  });

  it("prefers the override, then detection, then the unselected prompt", () => {
    expect(structureKindLabel("matrix", ["binary-tree"])).toBe("Grid");
    expect(structureKindLabel("graph", ["binary-tree"])).toBe("Graph");
    expect(structureKindLabel("directed-graph", ["undirected-graph"])).toBe("Directed graph");
    expect(structureKindLabel("undirected-graph", ["directed-graph"])).toBe("Undirected graph");
    expect(structureKindLabel(undefined, ["binary-tree", "linked-list"])).toBe("Binary tree + Linked list");
    expect(structureKindLabel(undefined, [undefined])).toBe("Structure");
    expect(structureKindLabel(undefined)).toBe("Structure");
  });

  it("lists explicit kinds in a stable order", () => {
    expect(structureKindOptions()).toEqual([
      ["binary-tree", "Binary tree"],
      ["nary-tree", "N-ary tree"],
      ["linked-list", "Linked list"],
      ["random-list", "Random pointer list"],
      ["matrix", "Grid"],
      ["directed-graph", "Directed graph"],
      ["undirected-graph", "Undirected graph"],
    ]);
  });
});
