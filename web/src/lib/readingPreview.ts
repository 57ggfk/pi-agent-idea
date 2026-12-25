export type ReadingPreviewKind = "block" | "message";

export interface ReadingPreviewPayload {
  kind: ReadingPreviewKind;
  label: string;
  html: string;
}

const CONTROL_SELECTORS = [
  ".block-actions",
  ".inline-math-actions",
  ".block-header",
  ".code-gutter",
  ".msg-actions",
  "button",
  "input",
  "textarea",
  "select",
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
].join(", ");

/**
 * Removes interactive chrome from a cloned reading-preview tree.
 *
 * The source DOM stays untouched: callers pass a clone. Besides obvious
 * controls, a narrow inline graphic's lane padding is reset — the lane only
 * existed to hold an action bar that the preview does not show.
 */
export function stripPreviewControls(root: Element): Element {
  root.querySelectorAll(CONTROL_SELECTORS).forEach((node) => node.remove());
  root.classList.remove("has-block-actions", "is-actions-visible");
  root.querySelectorAll(".has-block-actions, .is-actions-visible").forEach((node) => {
    node.classList.remove("has-block-actions", "is-actions-visible");
  });
  root.querySelectorAll<HTMLElement>(".copyable-frame[data-lane]").forEach((frame) => {
    frame.removeAttribute("data-lane");
    frame.removeAttribute("data-align");
    frame.style.paddingTop = "";
  });
  return root;
}

export function buildReadingPreviewPayload(
  source: Element,
  kind: ReadingPreviewKind,
  label: string,
): ReadingPreviewPayload {
  const clone = source.cloneNode(true) as Element;
  stripPreviewControls(clone);
  return { kind, label, html: clone.outerHTML };
}
