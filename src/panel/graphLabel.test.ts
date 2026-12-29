import { describe, expect, it } from "vitest";

import { buildPanes } from "../core/build.js";
import type { StructureKind } from "../core/types.js";
import { graphLabel } from "./graphLabel.js";

function panes(input: string, override: StructureKind = "binary-tree") {
  return buildPanes(input, null, { override }).panes;
}

describe("graphLabel", () => {
  it("names a single tree by kind and node count", () => {
    expect(graphLabel(panes("[4,2,7,1,3,6,9]"))).toBe("Binary tree, 7 nodes");
  });

  it("uses the singular for one node", () => {
    expect(graphLabel(panes("[1]"))).toBe("Binary tree, 1 node");
  });

  it("describes grids by rows and columns", () => {
    expect(graphLabel(panes("[[1,0,1],[0,1,0]]", "matrix"))).toBe("Grid, 2 rows by 3 columns");
  });

  it("counts random pointer list nodes once per pair", () => {
    expect(graphLabel(panes("[[7,null],[13,0],[11,2]]", "random-list"))).toBe("Random pointer list, 3 nodes");
  });

  it("distinguishes directed and undirected graphs", () => {
    expect(graphLabel(panes("[[1,2],[0,3],[1,4],[2,3],[1,3]]", "directed-graph"))).toBe("Directed graph, 5 nodes");
    expect(graphLabel(panes("[[1,2],[0,3],[1,4],[2,3],[1,3]]", "undirected-graph"))).toBe("Undirected graph, 5 nodes");
  });

  it("prefixes each pane with its title when there are several", () => {
    expect(graphLabel(panes("[1,2,3]\n[4,5]"))).toBe("arg 1: Binary tree, 3 nodes; arg 2: Binary tree, 2 nodes");
  });
});
