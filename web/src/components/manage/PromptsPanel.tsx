import { Fragment, useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";
import type { TFunction } from "i18next";
import type {
  PromptNameError,
  PromptScope,
  PromptTemplate,
} from "../../lib/prompts";
import { groupTemplates, validatePromptName } from "../../lib/prompts";
import { manageApi, restartPiProcess, type PromptsListResult } from "../../manage";
import { shortPath } from "../../lib/shortPath";
import type { Bridge } from "../../bridge/types";

export type PromptsProps = {
  api: ReturnType<typeof manageApi>;
  bridge: Bridge;
  t: TFunction;
};

const EMPTY_LIST: PromptsListResult = {
  ok: true,
  userDir: "",
  homeDir: "",
  templates: [],
};

export const PromptsReloadBar = ({
  dirty,
  busy,
  t,
  onReload,
}: {
  dirty: boolean;
  busy: boolean;
  t: TFunction;
  onReload: () => void;
}): ReactElement | null => {
  if (!dirty) return null;
  return (
    <div data-testid="prompts-reload-bar" className="outcome-banner outcome-ok">
      <span>{t("skill.reloadNeeded")}</span>
      <button
        data-testid="prompts-reload-btn"
        type="button"
        className="btn"
        disabled={busy}
        onClick={onReload}
      >
        {t("skill.reload")}
      </button>
    </div>
  );
};

export const PromptsList = ({
  phase,
  t,
  error,
  onRetry,
  templates = [],
  userDir,
  projectDir,
  homeDir,
  onEdit,
  onDelete,
}: {
  phase: "loading" | "failed" | "ready";
  t: TFunction;
  error?: string;
  onRetry?: () => void;
  templates?: PromptTemplate[];
  userDir?: string;
  projectDir?: string;
  homeDir?: string;
  onEdit?: (prompt: PromptTemplate) => void;
  onDelete?: (prompt: PromptTemplate) => void;
}): ReactElement => {
  if (phase === "loading") {
    return (
      <p data-testid="prompts-loading" className="panel-empty">
        {t("prompts.loading")}
      </p>
    );
  }
  if (phase === "failed") {
    return (
      <div data-testid="prompts-failed" className="outcome-banner outcome-fail">
        <p>{t("prompts.loadFailed")}</p>
        {error ? <p>{error}</p> : null}
        <button
          data-testid="prompts-retry"
          type="button"
          className="btn"
          onClick={onRetry}
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }
  const split = groupTemplates(templates);
  const groups: Array<{ scope: PromptScope; dir: string; rows: PromptTemplate[] }> = [];
  if (split.user.length > 0) {
    groups.push({ scope: "user", dir: userDir ?? "", rows: split.user });
  }
  if (projectDir && split.project.length > 0) {
    groups.push({ scope: "project", dir: projectDir ?? "", rows: split.project });
  }
  if (groups.length === 0) {
    return (
      <p data-testid="prompts-empty" className="panel-empty">
        {t("prompts.empty")}
      </p>
    );
  }
  return (
    <ul className="prompts-list">
      {groups.map((group) => (
        <Fragment key={group.scope}>
          <li
            data-testid={"prompts-group-" + group.scope}
            className="prompts-group"
          >
            {t(
              group.scope === "user" ? "prompts.userGroup" : "prompts.projectGroup",
              {
                dir: shortPath(group.dir, homeDir ?? ""),
              },
            )}
          </li>
          {group.rows.map((prompt) => (
            <li
              key={prompt.scope + ":" + prompt.name}
              data-testid="prompts-row"
              data-name={prompt.name}
              data-scope={prompt.scope}
              className="panel-row"
            >
              <div className="panel-row-main">
                <span className="panel-row-title mono">/{prompt.name}</span>
                {prompt.description ? (
                  <span className="panel-row-sub prompts-desc">
                    {prompt.description}
                  </span>
                ) : null}
                {prompt.argumentHint ? (
                  <span className="prompts-arg mono">{prompt.argumentHint}</span>
                ) : null}
              </div>
              <div className="panel-row-actions">
                {onEdit ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => onEdit(prompt)}
                  >
                    {t("skill.edit")}
                  </button>
                ) : null}
                {onDelete ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => onDelete(prompt)}
                  >
                    {t("common.delete")}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </Fragment>
      ))}
    </ul>
  );
};

/**
 * The i18n key of each refusal reason — written out so the key stays a
 * literal the type checker can verify (a template literal would lose that).
 */
const NAME_ERROR_KEYS = {
  empty: "prompts.nameError.empty",
  tooLong: "prompts.nameError.tooLong",
  illegal: "prompts.nameError.illegal",
} as const satisfies Record<PromptNameError, string>;

/**
 * The reason a proposed command name cannot be used, rendered under the name
 * field.
 *
 * Without it the create button just goes grey and the user is left guessing —
 * the panel has to say **why** a name is refused (empty / too long / illegal
 * characters).
 */
export const PromptNameHint = ({
  error,
  t,
}: {
  error: PromptNameError | null;
  t: TFunction;
}): ReactElement | null => {
  if (!error) return null;
  return (
    <p id="prompts-name-error" data-testid="prompts-name-error" className="prompt-name-error">
      {t(NAME_ERROR_KEYS[error])}
    </p>
  );
};

export const PromptsPanel = ({
  api,
  bridge,
  t,
}: PromptsProps): ReactElement => {
  const [phase, setPhase] = useState<"loading" | "failed" | "ready">("loading");
  const [error, setError] = useState("");
  const [list, setList] = useState<PromptsListResult>(EMPTY_LIST);
  const [reloadDirty, setReloadDirty] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftScope, setDraftScope] = useState<PromptScope>("user");
  const [draftText, setDraftText] = useState("");
  const [editing, setEditing] = useState<{ scope: PromptScope; name: string } | null>(
    null,
  );
  const [editorText, setEditorText] = useState("");
  const [confirming, setConfirming] = useState<{ scope: PromptScope; name: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const refresh = useCallback(async () => {
    setPhase("loading");
    setError("");
    try {
      const res = await api.promptsList();
      if (!res.ok) {
        setPhase("failed");
        setError(res.error ?? "");
        return;
      }
      setList(res);
      setPhase("ready");
    } catch (e) {
      setPhase("failed");
      setError((e as Error).message);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const templates = list.templates ?? [];
  // The name is validated on every keystroke, but the hint only shows once
  // there is something to complain about: a name that is not yet typed, in an
  // untouched form, is not an error worth shouting about. Once the body has
  // text, an empty name IS the reason the create button stays grey.
  const trimmedName = draftName.trim();
  const draftNameError: PromptNameError | null = validatePromptName(trimmedName);
  const showNameError =
    draftNameError !== null && (trimmedName !== "" || draftText.trim() !== "");
  const canCreate = draftNameError === null && draftText.trim().length > 0;

  const markMutated = () => {
    setReloadDirty(true);
    setActionError("");
  };

  const create = async () => {
    const name = draftName.trim();
    if (validatePromptName(name) !== null || draftText.trim().length === 0) return;
    setBusy(true);
    setActionError("");
    try {
      const res = await api.promptSave({ name, scope: draftScope, text: draftText });
      if (!res.ok) {
        setActionError(res.error ?? "");
        return;
      }
      setCreating(false);
      setDraftName("");
      setDraftText("");
      markMutated();
      setMessage(t("prompts.saved"));
      await refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const openEditor = async (prompt: PromptTemplate) => {
    setBusy(true);
    setActionError("");
    try {
      const res = await api.promptRead({ name: prompt.name, scope: prompt.scope });
      if (!res.ok) {
        setActionError(res.error ?? "");
        return;
      }
      setEditing({ scope: prompt.scope, name: prompt.name });
      setEditorText(res.text ?? "");
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveEditor = async () => {
    if (!editing) return;
    setBusy(true);
    setActionError("");
    try {
      const res = await api.promptSave({
        name: editing.name,
        scope: editing.scope,
        text: editorText,
      });
      if (!res.ok) {
        setActionError(res.error ?? "");
        return;
      }
      setEditing(null);
      markMutated();
      setMessage(t("prompts.saved"));
      await refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!confirming) return;
    setBusy(true);
    setActionError("");
    try {
      const res = await api.promptDelete({
        name: confirming.name,
        scope: confirming.scope,
      });
      if (!res.ok) {
        setActionError(res.error ?? "");
        setConfirming(null);
        return;
      }
      setConfirming(null);
      markMutated();
      setMessage(t("prompts.deleted"));
      await refresh();
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setReloading(true);
    try {
      await restartPiProcess(bridge);
      setReloadDirty(false);
    } finally {
      setReloading(false);
    }
  };

  const toggleCreate = () => {
    setCreating((v) => !v);
    setDraftName("");
    setDraftText("");
    setActionError("");
  };

  return (
    <div data-testid="prompts-panel">
      <div className="panel-toolbar">
        <button
          data-testid="prompts-refresh"
          type="button"
          className="btn"
          disabled={busy || phase === "loading"}
          onClick={() => void refresh()}
        >
          {t("skill.refresh")}
        </button>
        <button
          data-testid="prompts-new"
          type="button"
          className="btn"
          disabled={busy}
          onClick={toggleCreate}
        >
          {creating ? t("common.cancel") : t("prompts.new")}
        </button>
      </div>

      <PromptsReloadBar dirty={reloadDirty} busy={reloading} t={t} onReload={reload} />

      {creating ? (
        <div data-testid="prompts-create" className="prompt-form">
          <input
            className="select"
            data-testid="prompts-name"
            aria-label={t("prompts.name")}
            aria-invalid={showNameError || undefined}
            aria-describedby={showNameError ? "prompts-name-error" : undefined}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
          />
          <PromptNameHint error={showNameError ? draftNameError : null} t={t} />
          <select
            className="select"
            data-testid="prompts-scope"
            aria-label={t("prompts.scope")}
            value={draftScope}
            onChange={(e) => setDraftScope(e.target.value as PromptScope)}
          >
            <option value="user">{t("skill.user")}</option>
            <option value="project">{t("skill.project")}</option>
          </select>
          <textarea
            className="prompt-text"
            data-testid="prompts-draft"
            aria-label={t("prompts.body")}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={8}
          />
          <div className="prompt-form-actions">
            <button
              data-testid="prompts-create-confirm"
              type="button"
              className="btn"
              disabled={!canCreate || busy}
              onClick={() => void create()}
            >
              {t("skill.create")}
            </button>
            <button
              data-testid="prompts-create-cancel"
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={toggleCreate}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}

      {editing ? (
        <div data-testid="prompts-editor" className="prompt-form">
          <div className="prompt-editor-head">
            <span className="mono">/{editing.name}</span>
            <span className="prompt-scope">
              {editing.scope === "user" ? t("skill.user") : t("skill.project")}
            </span>
          </div>
          <textarea
            className="prompt-text"
            data-testid="prompts-editor-text"
            aria-label={t("prompts.body")}
            value={editorText}
            onChange={(e) => setEditorText(e.target.value)}
            rows={14}
          />
          <div className="prompt-form-actions">
            <button
              data-testid="prompts-editor-save"
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void saveEditor()}
            >
              {t("common.save")}
            </button>
            <button
              data-testid="prompts-editor-cancel"
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setEditing(null)}
            >
              {t("common.cancel")}
            </button>
          </div>
        </div>
      ) : null}

      {confirming ? (
        <div data-testid="prompts-confirm" className="outcome-banner outcome-fail">
          <span>{t("prompts.deleteConfirm", { name: confirming.name })}</span>
          <button
            data-testid="prompts-delete-confirm"
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void remove()}
          >
            {t("common.delete")}
          </button>
          <button
            data-testid="prompts-delete-cancel"
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => setConfirming(null)}
          >
            {t("common.cancel")}
          </button>
        </div>
      ) : null}

      {message ? (
        <div className="outcome-banner outcome-ok" role="status">
          {message}
        </div>
      ) : null}
      {actionError ? (
        <div data-testid="prompts-action-error" className="outcome-banner outcome-fail">
          {actionError}
        </div>
      ) : null}

      <PromptsList
        phase={phase}
        t={t}
        error={error}
        onRetry={() => void refresh()}
        templates={templates}
        userDir={list.userDir}
        projectDir={list.projectDir}
        homeDir={list.homeDir}
        onEdit={(prompt) => void openEditor(prompt)}
        onDelete={(prompt) =>
          setConfirming({ scope: prompt.scope, name: prompt.name })
        }
      />
    </div>
  );
};
