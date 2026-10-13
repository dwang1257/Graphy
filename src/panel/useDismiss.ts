import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

export function useDismiss(root: RefObject<HTMLElement>, open: boolean, onClose: (refocus: boolean) => void): void {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const doc = root.current?.ownerDocument;
    if (!doc) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") close.current(true);
    };
    const onPointer = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) close.current(false);
    };
    doc.addEventListener("keydown", onKey);
    doc.addEventListener("pointerdown", onPointer);
    return () => {
      doc.removeEventListener("keydown", onKey);
      doc.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
}
