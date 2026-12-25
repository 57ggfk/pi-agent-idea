/**
 * Typing `+` at the start of the draft or right after whitespace opens the
 * existing composer plus menu, mirroring how `/` opens the slash menu.
 *
 * The trigger is intentionally narrow: a `+` inside ordinary text (`a+b`,
 * `foo(+`) must stay literal. When the trigger fires, the keystroke is
 * consumed — any selected text is removed and the `+` never reaches the
 * textarea, so the menu opens against the draft the user actually had.
 */

export interface PlusTriggerInput {
  text: string;
  selectionStart: number;
  selectionEnd: number;
  key: string;
  composing?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  plusActive?: boolean;
}

export interface PlusTriggerResult {
  text: string;
  caret: number;
  textChanged: boolean;
}

export function resolvePlusTrigger(input: PlusTriggerInput): PlusTriggerResult | null {
  const {
    text,
    key,
    composing = false,
    ctrlKey = false,
    metaKey = false,
    altKey = false,
    repeat = false,
    plusActive = false,
  } = input;

  if (key !== "+" || composing || ctrlKey || metaKey || altKey || repeat || plusActive) {
    return null;
  }

  const length = text.length;
  const start = Math.max(0, Math.min(input.selectionStart, input.selectionEnd, length));
  const end = Math.max(start, Math.min(Math.max(input.selectionStart, input.selectionEnd), length));

  // Line start, or any whitespace boundary (space, tab, newline, CRLF).
  if (start > 0 && !/\s/.test(text[start - 1])) return null;

  const next = text.slice(0, start) + text.slice(end);
  return { text: next, caret: start, textChanged: next !== text };
}
