import { useCallback, useState } from "preact/hooks";

import type { Signature } from "../core/signature.js";
import { EMPTY_CUSTOM_CASE, type CustomCase, type DraftUpdate } from "./customCase.js";

export function useCustomCase(slug: string, signature: Signature | null) {
  const [customCases, setCustomCases] = useState<Record<string, CustomCase>>({});

  const updateCustomCase = useCallback(
    (update: (current: CustomCase) => CustomCase) => {
      setCustomCases((prev) => ({ ...prev, [slug]: update(prev[slug] ?? EMPTY_CUSTOM_CASE) }));
    },
    [slug],
  );

  const onDraft = useCallback(
    (update: DraftUpdate) => updateCustomCase((current) => ({ ...current, draft: update(current.draft, signature) })),
    [updateCustomCase, signature],
  );

  const applyDraft = useCallback(
    () => updateCustomCase((current) => ({ ...current, applied: current.draft, revision: current.revision + 1 })),
    [updateCustomCase],
  );

  return { customCase: customCases[slug] ?? EMPTY_CUSTOM_CASE, onDraft, applyDraft };
}
