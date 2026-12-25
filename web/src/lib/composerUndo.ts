/**
 * Issue #34 — undo for edits that bypass Chromium's native input stack.
 *
 * Typing, paste and Ctrl+Z still go through the textarea's own undo stack;
 * those must NOT be intercepted here. React-controlled writes (folded paste
 * tokens, IME composition commit, injected drafts) instead mutate the DOM
 * value directly, which discards Chromium's undo entries and leaves Ctrl+Z
 * with no in-field step. This small stack records only those writes so the
 * Composer can undo them explicitly, without touching browser-native undo
 * and without ever interfering with IDE undo outside the Composer.
 */

export interface ComposerUndoEntry {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface ComposerUndoSnapshot {
  text: string;
  selectionStart: number;
  selectionEnd: number;
}

export const COMPOSER_UNDO_LIMIT = 100;

export function isComposerUndoShortcut(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  nativeEvent?: { isComposing?: boolean };
  isComposing?: boolean;
  key: string;
}): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    !(event.nativeEvent?.isComposing ?? event.isComposing) &&
    event.key.toLowerCase() === "z"
  );
}

export class ComposerUndoStack {
  private entries: ComposerUndoEntry[] = [];

  clear(): void {
    this.entries = [];
  }

  get size(): number {
    return this.entries.length;
  }

  /** Records the value BEFORE a React-controlled write. */
  push(before: ComposerUndoSnapshot): void {
    const last = this.entries[this.entries.length - 1];
    if (last && last.value === before.text) return;
    this.entries.push({
      value: before.text,
      selectionStart: before.selectionStart,
      selectionEnd: before.selectionEnd,
    });
    if (this.entries.length > COMPOSER_UNDO_LIMIT) {
      this.entries = this.entries.slice(-COMPOSER_UNDO_LIMIT);
    }
  }

  /** Pops the previous value; returns null when the stack is empty. */
  pop(): ComposerUndoEntry | null {
    return this.entries.pop() ?? null;
  }
}
