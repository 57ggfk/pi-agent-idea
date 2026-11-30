import type { TFunction } from "i18next";

/**
 * i18n key of the "+" menu's empty line for a section that has no entries yet.
 *
 * The key travels as a constant because the plan fixes the key list (FR-12):
 * a caller may not invent a key name at the call site. It is exported so the
 * next phase — the plus-menu component — can hold the one allowed empty-state
 * key in a typed constant instead of writing the string again.
 */
export const PLUS_NOTICE_NO_COMMANDS_KEY = "plus.state.noCommands";

/**
 * What a completion menu shows when it has no row to offer.
 *
 * The three non-list states must be distinguishable at a glance (spec 003
 * FR-002): "loading" is in progress, "empty" is an answer, "failed" is a
 * fault — and only the last one offers a retry. Sharing one text for all
 * three is exactly the bug this replaces.
 *
 * The notice is shared: the composer's `@` and `/` menus and the "+" menu's
 * skill and command sections need the same three states. The wording
 * therefore arrives as props — the component itself knows no dictionary and
 * no store.
 */
export type MenuState = "list" | "loading" | "failed" | "empty";

/** The copy one notice renders. */
export interface MenuNoticeCopy {
  /** The loading line. */
  loading: string;
  /** The failure headline. */
  failed: string;
  /** The retry button's label. */
  retry: string;
  /**
   * The retry button's label while a retry is on the wire. Falls back to
   * `retry` when a caller has no wording for that state.
   */
  retrying?: string;
  /** The empty line — the caller's choice, see {@link plusNoticeCopy}. */
  empty: string;
}

export interface MenuNoticeProps {
  /** Which of the three non-list states to render. */
  state: Exclude<MenuState, "list">;
  /** Prefix of the data-testid attributes (`${testId}-loading` and friends). */
  testId: string;
  /** The localized copy. */
  copy: MenuNoticeCopy;
  /** The failure reason — shown under the headline, never swallowed. */
  error?: string;
  /** A request is on the wire, so the retry button is disabled. */
  busy?: boolean;
  onRetry: () => void;
}

/**
 * The notice itself — no dictionary, no store, only the copy it is handed.
 *
 * The retry button stays on `onMouseDown`: a click would move the focus to
 * the button first, and the composer would lose the caret the user is typing
 * into.
 */
export default function MenuNotice({
  state,
  testId,
  copy,
  error,
  busy,
  onRetry,
}: MenuNoticeProps) {
  if (state === "loading") {
    return (
      <div className="menu-empty menu-loading" data-testid={`${testId}-loading`} data-state="loading">
        {copy.loading}
      </div>
    );
  }
  if (state === "failed") {
    return (
      <div className="menu-empty menu-failed" data-testid={`${testId}-failed`} data-state="failed">
        <div className="menu-failed-title">{copy.failed}</div>
        {error ? (
          <div className="menu-failed-detail" data-testid={`${testId}-failed-detail`}>
            {error}
          </div>
        ) : null}
        <button
          type="button"
          className="menu-action"
          data-testid={`${testId}-retry`}
          disabled={busy}
          // mousedown, not click: the textarea must not lose focus first.
          onMouseDown={(e) => {
            e.preventDefault();
            onRetry();
          }}
        >
          {busy ? (copy.retrying ?? copy.retry) : copy.retry}
        </button>
      </div>
    );
  }
  return (
    <div className="menu-empty" data-testid={`${testId}-empty`} data-state="empty">
      {copy.empty}
    </div>
  );
}

/**
 * The composer's copy — the `@` file menu and the `/` slash menu.
 *
 * `what` names the list the menu is about; the wording follows the menu it
 * is shown in, so the two menus never read alike.
 */
export function composerNoticeCopy(t: TFunction, what: "files" | "commands"): MenuNoticeCopy {
  const subject = t(what === "files" ? "composer.menu.files" : "composer.menu.commands");
  return {
    loading: t("composer.menu.loading", { what: subject }),
    failed: t("composer.menu.failed", { what: subject }),
    retry: t("composer.retry"),
    retrying: t("composer.retrying"),
    empty: t("composer.menu.empty", { what: subject }),
  };
}

/**
 * The "+" menu's copy.
 *
 * The empty line is the caller's: "no commands yet" and "no skills yet" read
 * differently, so the notice must not pick one of them.
 */
export function plusNoticeCopy(t: TFunction, empty: string): MenuNoticeCopy {
  return {
    loading: t("plus.state.loading"),
    failed: t("plus.state.failed"),
    retry: t("plus.state.retry"),
    empty,
  };
}

/**
 * The "+" menu's copy for the command section — the one empty wording the
 * feature's key list provides (FR-12).
 */
export function plusNoCommandsCopy(t: TFunction): MenuNoticeCopy {
  return plusNoticeCopy(t, t(PLUS_NOTICE_NO_COMMANDS_KEY));
}
