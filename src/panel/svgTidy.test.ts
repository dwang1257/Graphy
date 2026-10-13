import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

import { svgTitle, tidySvg, XLINK_NS } from "./svgTidy.js";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><g id="graph0" class="graph"><title>G</title>
<g class="node"><title>a0</title><ellipse rx="20" ry="20"/><text>1</text></g>
<g class="edge"><title>a0&#45;&gt;a1</title><path d="M0,0"/></g>
<g class="node"><title>b_grid</title><a xlink:title="&lt;TABLE&gt;" data-graphy-href="graphy://cell/b/0/0"><polygon points="10,-20 10,-46 110,-46 110,-20 10,-20"/><text text-anchor="start" x="14" y="-27">2147483647</text></a></g>
</g></svg>`;

function tidied(): Element {
  const window = new Window();
  const root = new window.DOMParser().parseFromString(SVG, "image/svg+xml").documentElement as unknown as Element;
  tidySvg(root);
  return root;
}

describe("tidySvg", () => {
  it("moves Graphviz titles into attributes so they never show as tooltips", () => {
    const root = tidied();
    expect(root.getElementsByTagName("title")).toHaveLength(0);
    expect([...root.querySelectorAll("g")].map((g) => svgTitle(g))).toEqual(["G", "a0", "a0->a1", "b_grid"]);
    expect(root.querySelector("a")?.getAttributeNS(XLINK_NS, "title")).toBeNull();
    expect(root.querySelector("a")?.getAttribute("xlink:title")).toBeNull();
  });

  it("centers grid cell text in its cell", () => {
    const text = tidied().querySelector("a text");
    expect(text?.getAttribute("x")).toBe("60");
    expect(text?.getAttribute("text-anchor")).toBe("middle");
  });
});
