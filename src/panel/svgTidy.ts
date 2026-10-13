const TITLE_ATTR = "data-graphy-title";
export const XLINK_NS = "http://www.w3.org/1999/xlink";
const CELL_SELECTOR = '[data-graphy-href^="graphy://cell/"]';

export function svgTitle(element: Element): string | undefined {
  return element.getAttribute(TITLE_ATTR) ?? undefined;
}

export function tidySvg(root: Element): void {
  for (const title of [...root.getElementsByTagName("title")]) {
    const text = title.textContent?.trim();
    if (text) title.parentElement?.setAttribute(TITLE_ATTR, text);
    title.remove();
  }
  for (const anchor of root.getElementsByTagName("a")) {
    anchor.removeAttributeNS(XLINK_NS, "title");
    anchor.removeAttribute("title");
  }
  for (const cell of root.querySelectorAll(CELL_SELECTOR)) centerText(cell);
}

function centerText(cell: Element): void {
  const text = cell.querySelector("text");
  const xs = (cell.querySelector("polygon")?.getAttribute("points") ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((pair) => Number(pair.split(",")[0]))
    .filter(Number.isFinite);
  if (!text || xs.length === 0) return;
  text.setAttribute("x", String((Math.min(...xs) + Math.max(...xs)) / 2));
  text.setAttribute("text-anchor", "middle");
}
