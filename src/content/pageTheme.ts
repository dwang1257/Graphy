import type { Theme } from "../settings/schema.js";

export function readPageTheme(root: Element = document.documentElement): Theme {
  return root.classList.contains("dark") ? "dark" : "light";
}

export function watchPageTheme(onChange: (theme: Theme) => void, root: Element = document.documentElement): () => void {
  let current = readPageTheme(root);
  onChange(current);
  const observer = new MutationObserver(() => {
    const next = readPageTheme(root);
    if (next === current) return;
    current = next;
    onChange(next);
  });
  observer.observe(root, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
