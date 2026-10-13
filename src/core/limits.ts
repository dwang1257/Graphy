export const NODE_LIMIT = 100;
export const CELL_LIMIT = 2500;
export const EDGE_LIMIT = 225;

export type LimitUnit = "node" | "cell" | "edge";

const LIMITS: Record<LimitUnit, number> = { node: NODE_LIMIT, cell: CELL_LIMIT, edge: EDGE_LIMIT };

export function limitCopy(subject: string, unit: LimitUnit, count: number): string | undefined {
  const limit = LIMITS[unit];
  if (count <= limit) return undefined;
  const dense = unit === "edge" ? ", too dense to draw" : "";
  return `${subject} has ${count} ${unit}s${dense}. Graphy draws up to ${limit} ${unit}s.`;
}
