import { describe, expect, it } from "vitest";

import type { GraphModel } from "../types.js";
import { graphForm, graphLabel, isAdjacencyList, isDirectedGraph, parseGraph } from "./graph.js";

function summary(model: GraphModel) {
  return {
    directed: model.directed,
    nodes: model.nodes.map((node) => `${node.id}:${node.label}`),
    edges: model.edges.map((edge) => `${edge.from}${edge.undirected ? "-" : ">"}${edge.to}${edge.label ? `:${edge.label}` : ""}`),
  };
}

describe("graphForm", () => {
  it("reads edge lists, adjacency lists and adjacency matrices", () => {
    expect(graphForm([[1, 0]], { name: "prerequisites" })).toBe("edges");
    expect(graphForm([[1, 2], [3], [3], []], { name: "graph" })).toBe("adjacency");
    expect(graphForm([[1, 1, 0], [1, 1, 0], [0, 0, 1]], { name: "isConnected" })).toBe("matrix");
    expect(graphForm([[2, 4], [1, 3], [2, 4], [1, 3]], { name: "node", type: "Optional['Node']" })).toBe("adjacency");
    expect(graphForm([[1, 2], [3], []])).toBe("adjacency");
    expect(graphForm([[0, 1], [1, 2]])).toBe("edges");
  });

  it("rejects shapes that do not fit the parameter name", () => {
    expect(graphForm([[1, 2, 3, 4]], { name: "edges" })).toBeUndefined();
    expect(graphForm([[2147483647, -1], [0, 5]], { name: "rooms" })).toBeUndefined();
    expect(graphForm([1, 2, 3])).toBeUndefined();
  });

  it("does not read triangles or brick rows as adjacency lists", () => {
    expect(isAdjacencyList([[1], [2, 3], [1, 1, 1]])).toBe(false);
    expect(isAdjacencyList([[1], [1, 1], [1, 2, 1]])).toBe(false);
    expect(isAdjacencyList([[1], [2, 0], [0, 1, 3], [1, 2, 0, 3]])).toBe(false);
    expect(isAdjacencyList([[1, 2, 2, 1], [3, 1, 2], [1, 3, 2], [2, 4], [3, 1, 2], [1, 3, 1, 1]])).toBe(false);
    expect(isAdjacencyList([[1, 2], [3], [3], []])).toBe(true);
    expect(isAdjacencyList([[2, 3], [1], [1]])).toBe(true);
  });
});

describe("parseGraph", () => {
  it("adds isolated nodes from the count and keeps directed edges as given", () => {
    expect(summary(parseGraph([[1, 0], [2, 0]], "b", { name: "prerequisites", count: 4 }))).toEqual({
      directed: true,
      nodes: ["b0:0", "b1:1", "b2:2", "b3:3"],
      edges: ["b1>b0", "b2>b0"],
    });
  });

  it("switches to 1-indexed labels when no endpoint is 0", () => {
    expect(summary(parseGraph([[1, 3], [2, 3]], "b", { name: "trust", count: 3 })).nodes).toEqual(["b0:1", "b1:2", "b2:3"]);
    expect(summary(parseGraph([[1, 2, 1], [2, 3, 4]], "b", { name: "times", count: 4 })).nodes).toEqual(["b0:1", "b1:2", "b2:3", "b3:4"]);
    expect(summary(parseGraph([[0, 1]], "b", { name: "edges", count: 3 })).nodes).toEqual(["b0:0", "b1:1", "b2:2"]);
  });

  it("guesses the index base from endpoints, then from the parameter name", () => {
    const nodes = (edges: number[][], name: string, count: number) => summary(parseGraph(edges, "a", { name, count })).nodes.map((node) => node.split(":")[1]);

    expect(nodes([[1, 2], [2, 3]], "edges", 4)).toEqual(["0", "1", "2", "3"]);
    expect(nodes([[1, 2], [3, 4]], "edges", 5)).toEqual(["0", "1", "2", "3", "4"]);
    expect(nodes([[2, 1, 1], [2, 3, 1], [3, 4, 1]], "times", 4)).toEqual(["1", "2", "3", "4"]);
    expect(nodes([[1, 2, 1]], "times", 3)).toEqual(["1", "2", "3"]);
    expect(nodes([], "trust", 2)).toEqual(["1", "2"]);
    expect(nodes([], "prerequisites", 2)).toEqual(["0", "1"]);
  });

  it("keeps parallel edges and their weights", () => {
    expect(summary(parseGraph([[0, 1, 5], [1, 0, 3], [1, 2, 7]], "a", { name: "edges" }))).toEqual({
      directed: false,
      nodes: ["a0:0", "a1:1", "a2:2"],
      edges: ["a0-a1:5", "a1-a0:3", "a1-a2:7"],
    });
    expect(summary(parseGraph([["JFK", "KUL"], ["JFK", "NRT"], ["NRT", "JFK"], ["JFK", "KUL"]], "a", { name: "tickets" })).edges)
      .toEqual(["a0>a1", "a0>a2", "a2>a0", "a0>a1"]);
  });

  it("draws Flower Planting paths undirected and Destination City paths directed", () => {
    expect(parseGraph([[1, 2], [2, 3], [3, 1]], "a", { name: "paths", count: 3 }).directed).toBe(false);
    expect(parseGraph([["London", "New York"], ["New York", "Lima"]], "a", { name: "paths" }).directed).toBe(true);
  });

  it("uses string labels in first-seen order", () => {
    expect(summary(parseGraph([["MUC", "LHR"], ["JFK", "MUC"]], "a", { name: "tickets" })).nodes).toEqual(["a0:MUC", "a1:LHR", "a2:JFK"]);
  });

  it("draws symmetric adjacency lists undirected and asymmetric ones directed", () => {
    expect(summary(parseGraph([[1, 2], [0], [0]], "a", { name: "graph" }))).toEqual({
      directed: false,
      nodes: ["a0:0", "a1:1", "a2:2"],
      edges: ["a0-a1", "a0-a2"],
    });
    expect(summary(parseGraph([[1, 2], [3], [3], []], "a", { name: "graph" })).edges).toEqual(["a0>a1", "a0>a2", "a1>a3", "a2>a3"]);
  });

  it("numbers Node adjacency lists from 1 and reads 0/1 matrices without self loops", () => {
    expect(summary(parseGraph([[2], [1]], "a", { name: "node", type: "Node" }))).toEqual({
      directed: false,
      nodes: ["a0:1", "a1:2"],
      edges: ["a0-a1"],
    });
    expect(summary(parseGraph([[1, 1, 0], [1, 1, 0], [0, 0, 1]], "a", { name: "isConnected" })).edges).toEqual(["a0-a1"]);
  });

  it("lets an explicit directed flag override edge-list and adjacency-list heuristics", () => {
    expect(summary(parseGraph([[1, 2], [0, 3], [1, 4], [2, 3], [1, 3]], "a", { name: "edges", directed: true }))).toEqual({
      directed: true,
      nodes: ["a0:0", "a1:1", "a2:2", "a3:3", "a4:4"],
      edges: ["a1>a2", "a0>a3", "a1>a4", "a2>a3", "a1>a3"],
    });
    expect(summary(parseGraph([[1, 0], [2, 0]], "a", { name: "prerequisites", directed: false }))).toEqual({
      directed: false,
      nodes: ["a0:0", "a1:1", "a2:2"],
      edges: ["a1-a0", "a2-a0"],
    });
    expect(summary(parseGraph([[1, 2], [0], [0]], "a", { name: "graph", directed: true }))).toEqual({
      directed: true,
      nodes: ["a0:0", "a1:1", "a2:2"],
      edges: ["a0>a1", "a0>a2", "a1>a0", "a2>a0"],
    });
    expect(summary(parseGraph([[1, 2], [3], [3], []], "a", { name: "graph", directed: false }))).toEqual({
      directed: false,
      nodes: ["a0:0", "a1:1", "a2:2", "a3:3"],
      edges: ["a0-a1", "a0-a2", "a1-a3", "a2-a3"],
    });
    expect(isDirectedGraph([[1, 2], [0, 3]], { name: "edges" })).toBe(false);
    expect(isDirectedGraph([[1, 2], [0, 3]], { name: "edges", directed: true })).toBe(true);
    expect(isDirectedGraph([[1, 2], [3], [3], []], { name: "graph" })).toBe(true);
    expect(isDirectedGraph([[1, 2], [0], [0]], { name: "graph" })).toBe(false);
  });

  it("matches labels the way the tracer prints them", () => {
    expect(graphLabel("New York, NY")).toBe("New%20York%2C%20NY");
    expect(graphLabel("a=b%\t\u{E000}")).toBe("a%3Db%25%09%E000");
    expect(graphLabel("abcdefghijklX")).not.toBe(graphLabel("abcdefghijklY"));
    expect(graphLabel("a b")).not.toBe(graphLabel("a_b"));
  });
});
