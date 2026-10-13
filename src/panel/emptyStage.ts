export const EMPTY_STAGE_COPY = "Add a testcase to see its graph.";

export const EMPTY_CUSTOM_COPY = "Fill in the inputs and press Enter.";

export function isEmptyStage(input: {
  caseInput: string;
  nodeCount: number;
  hasFailure: boolean;
  hasPane: boolean;
}): boolean {
  if (!input.caseInput.trim()) return true;
  return input.nodeCount === 0 && !input.hasFailure && !input.hasPane;
}
