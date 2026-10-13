import { emptyModel, type GraphModel, type Links } from "../types.js";
import { isArray, scalarText, type LCValue } from "./value.js";

export function isNaryTree(value: LCValue): boolean {
  if (!isArray(value) || value.some(isArray)) return false;
  return value.length === 0 || (value[0] !== null && (value.length === 1 || value[1] === null));
}

export function parseNaryTree(value: LCValue, title: string | undefined, paneId: string): GraphModel {
  const links: Links = {};
  const model: GraphModel = { ...emptyModel("nary-tree", title), links };
  if (!isArray(value) || value.length === 0) return model;
  const rootValue = value[0];
  if (rootValue === null || rootValue === undefined) {
    if (value.some((raw) => raw !== null)) throw new Error("N-ary tree input contains an unreachable value.");
    return model;
  }

  const add = (raw: LCValue): string => {
    const id = `${paneId}${model.nodes.length}`;
    model.nodes.push({ id, label: scalarText(raw), role: model.nodes.length === 0 ? "root" : "normal" });
    links[id] = {};
    return id;
  };
  const queue = [add(rootValue)];
  let head = 0;
  let cursor = 2;
  while (cursor < value.length) {
    const parent = queue[head++];
    if (parent === undefined) {
      if (value.slice(cursor).some((raw) => raw !== null)) throw new Error("N-ary tree input contains an unreachable value.");
      break;
    }
    const children: string[] = [];
    for (; cursor < value.length && value[cursor] !== null; cursor += 1) children.push(add(value[cursor] ?? null));
    cursor += 1;
    if (children.length > 0) links[parent] = { children };
    queue.push(...children);
  }
  return model;
}
