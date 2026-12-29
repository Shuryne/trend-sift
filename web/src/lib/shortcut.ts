export function searchShortcut(e: KeyboardEvent) {
  if (e.altKey || e.isComposing || e.defaultPrevented || document.querySelector("dialog[open]"))
    return false;
  const modifier = e.ctrlKey || e.metaKey;
  if (modifier) return e.key.toLowerCase() === "k" && !e.shiftKey;
  return (
    e.key === "/" &&
    !(
      e.target instanceof Element &&
      e.target.closest('input, textarea, select, [contenteditable="true"]')
    )
  );
}
