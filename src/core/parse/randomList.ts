import { emptyModel, type GraphModel, type Links } from "../types.js";
import { isArray, scalarText, type LCValue } from "./value.js";

function isPair(entry: LCValue, size: number): entry is [LCValue, number | null] {
  if (!isArray(entry) || entry.length !== 2) return false;
  const [label = null, random = null] = entry;
  if (label === null || isArray(label)) return false;
  return random === null || (typeof random === "number" && Number.isInteger(random) && random >= 0 && random < size);
}

export function isRandomList(value: LCValue): value is Array<[LCValue, number | null]> {
  return isArray(value) && value.every((entry) => isPair(entry, value.length));
}

export function parseRandomList(value: LCValue, title: string, paneId: string): GraphModel {
  const pairs = isRandomList(value) ? value : [];
  const links: Links = {};
  const model: GraphModel = { ...emptyModel("random-list", title), links };
  const ids = pairs.map((_, i) => `${paneId}${i}`);
  pairs.forEach(([label, random], i) => {
    const id = ids[i]!;
    const next = ids[i + 1];
    const to = random === null ? undefined : ids[random];
    model.nodes.push({ id, label: scalarText(label), role: i === 0 ? "root" : "normal" });
    links[id] = { ...(next ? { next } : {}), ...(to ? { random: to } : {}) };
  });
  return model;
}
