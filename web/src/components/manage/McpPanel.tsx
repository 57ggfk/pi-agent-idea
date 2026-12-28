import React, { useCallback, useEffect, useRef, useState } from "react";
import { OutcomeBanner } from "../ManageView";
import type { manageApi, McpListResult, McpServerInfo, McpToolsResult } from "../../manage";
import { useT } from "../../i18n/useT";
import { buildMcpAddPayload, type McpAddForm } from "../../lib/mcpAddForm";
import { buildMcpEditPayload, mcpEntryToForm, type McpEntryConfig } from "../../lib/mcpEditForm";
import { isFieldRequired, isFieldVisible, type McpProtocol } from "../../lib/mcpProtocol";
import {
  isSessionServer,
  mergeSessionRow,
  rowActions,
  scopeTag,
  sessionAutoState,
  sessionHintKey,
  sessionProbeDisabled,
  sessionToggleLocked,
  showsEmptyState,
  showsLoadingState,
} from "../../lib/mcpPanelStates";
import { describeProbeResult, type ProbeLine } from "../../lib/mcpProbe";
import { mcpNameClash } from "../../lib/mcpNameClash";
import { probeParams, removeParams } from "../../lib/mcpRowParams";
import { McpToolCatalog } from "./McpToolCatalog";

export default function McpPanel({ api }: { api: ReturnType<typeof manageApi> }) {
  const { t } = useT();
  // The probe banner's key is a runtime string from the helper result, not a
  // literal locale key — react-i18next types keys as a literal union, so
  // widen once here instead of at both call sites.
  const bannerT = (key: string, params?: Record<string, unknown>): string =>
    (t as unknown as (k: string, o?: Record<string, unknown>) => string)(key, params);
  const [result, setResult] = useState<McpListResult | null>(null);
  // pi mcp list really connects every enabled server, so the first open of the
  // tab waits ~60s for the command. Without a loading state the panel
  // renders the empty state during that fetch — the user reads "no servers
  // configured" and closes the tab before the data arrives.
  const [loading, setLoading] = useState(true);
  const [outcome, setOutcome] = useState<{ ok: boolean; error?: string; output?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  // Connection test (spec 20261209-110300 US4): one banner per scope — saved
  // rows probe by name, the add form probes its own unsaved values.
  const [probe, setProbe] = useState<ProbeLine | null>(null);
  const [probing, setProbing] = useState<string | null>(null);
  const [formProbe, setFormProbe] = useState<ProbeLine | null>(null);
  const [formProbing, setFormProbing] = useState(false);
  // Tool catalog (spec 20261209-110300 US5): one open catalog per server row.
  const [toolCatalogs, setToolCatalogs] = useState<Record<string, McpToolsResult | null>>({});
  // Which server rows currently show their tool catalog. The "Tools" button is
  // a two-way switch (20261210 feedback): click loads the catalog, click again
  // collapses it back to the server row only.
  const [toolCatalogOpen, setToolCatalogOpen] = useState<Record<string, boolean>>({});
  const [toolBusy, setToolBusy] = useState<string | null>(null);
  // Synchronous locks (React state updates are async — rapid clicks within
  // one frame or before re-render must still not spawn duplicate jobs).
  const refreshInFlightRef = useRef(false);
  const opInFlightRef = useRef(false);
  const probeInFlightRef = useRef(false);
  const toolInFlightRef = useRef(false);
  // Edit (2026-12-12): one server's form at a time, opened from its row and
  // prefilled with what the backend reports for the file that defines it.
  // `entry` is null while loading, `undefined` when nothing is open.
  const [editing, setEditing] = useState<{ name: string; scope: string } | null>(null);
  const [editEntry, setEditEntry] = useState<McpEntryConfig | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [editForm, setEditForm] = useState<McpAddForm | null>(null);
  const [editProbe, setEditProbe] = useState<ProbeLine | null>(null);
  const [editProbing, setEditProbing] = useState(false);
  const [form, setForm] = useState<McpAddForm>({
    name: "",
    protocol: "",
    command: "",
    args: "",
    url: "",
    cwd: "",
    headers: "",
    env: "",
    description: "",
    exposure: "",
  });

  const refresh = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setBusy(true);
    setLoading(true);
    setProbe(null);
    try {
      const res = await api.mcpList();
      if (res?.busy) return;
      setResult(res);
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
      refreshInFlightRef.current = false;
      setBusy(false);
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Fast session-only sync (~5ms, never runs `pi mcp list`): polls every 2s and
  // runs immediately on Refresh click so toggling the IDE's own MCP server
  // from its floating widget reflects here without IDE restart or slow re-list.
  const applySessionEntry = useCallback((session: McpServerInfo | null | undefined) => {
    setResult((cur) =>
      cur && cur.raw
        ? { ...cur, raw: { ...cur.raw, servers: mergeSessionRow(cur.raw.servers ?? [], session) } }
        : cur,
    );
  }, []);

  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const res = await api.mcpSessionState();
        if (!stopped && res.ok) applySessionEntry(res.session);
      } catch {
        // Keep the last known session row on transient bridge hiccups.
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [api, applySessionEntry]);

  const servers = result?.raw?.servers ?? [];

  // Automatic registration (2026-12-14): the IDE's own server is wired in
  // without the user ticking anything, so the panel announces it — and where
  // to switch it off — instead of leaving a row the user never asked for.
  const sessionRow = servers.find((s) => isSessionServer(s));
  const sessionState = sessionRow ? sessionAutoState(sessionRow) : null;
  const sessionHint = sessionRow ? sessionHintKey(sessionRow) : null;

  const act = async (run: () => Promise<{ ok: boolean; error?: string; output?: string }>) => {
    if (opInFlightRef.current || refreshInFlightRef.current) return;
    opInFlightRef.current = true;
    setBusy(true);
    setOutcome(null);
    setNotice(null);
    setProbe(null);
    try {
      const res = await run();
      setOutcome(res);
      if (res.ok) await refresh();
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
      opInFlightRef.current = false;
      setBusy(false);
    }
  };

  /**
   * Toggles a server without touching its configuration.
   *
   * Two things the UI must not hide: a project override can keep the server
   * running after a user-level disable, and a server that is already connected
   * stays connected until the session restarts (spec 001 FR-004).
   */
  const toggle = async (args: {
    name: string;
    scope: string;
    enabled: boolean;
    wasConnected: boolean;
  }) => {
    if (opInFlightRef.current || probeInFlightRef.current || toolInFlightRef.current) return;
    opInFlightRef.current = true;
    setBusy(true);
    setOutcome(null);
    setNotice(null);
    try {
      const res = await api.mcpSetEnabled({
        name: args.name,
        scope: args.scope,
        enabled: args.enabled,
      });
      if (!res.ok) {
        setOutcome({ ok: false, error: res.error || t("manage.mcp.stateError") });
        return;
      }
      if (args.scope === "session") {
        // Session-level switch: update the row locally right now. Running a
        // full `pi mcp list` here made every toggle spawn a 60s+ CLI call and
        // let rapid clicks pile up child processes until the UI froze.
        setResult((cur) =>
          cur && cur.raw
            ? {
                ...cur,
                raw: {
                  ...cur.raw,
                  servers: (cur.raw.servers ?? []).map((item) =>
                    isSessionServer(item)
                      ? { ...item, enabled: args.enabled, state: args.enabled ? "pending" : "disabled", auto: false, hint: undefined }
                      : item,
                  ),
                },
              }
            : cur,
        );
        if (!args.enabled) setNotice(t("manage.mcp.sessionDisabled"));
        return;
      }
      if (res.warning) {
        setNotice(res.warning);
      } else if (!args.enabled && args.wasConnected) {
        setNotice(t("manage.mcp.offNextSession", { name: args.name }));
      }
      await refresh();
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
      opInFlightRef.current = false;
      setBusy(false);
    }
  };

  /**
   * Tests a saved server by name and scope — the backend reads its config
   * from the file that defines it, so the payload carries no secrets across
   * the bridge twice. A session-level row is addressed by its endpoint
   * instead; see [probeParams].
   */
  const testRow = async (args: { name: string; scope: string; url?: string }) => {
    if (probeInFlightRef.current || opInFlightRef.current || toolInFlightRef.current) return;
    if (args.scope === "session" && (!args.url || args.url.trim() === "")) return;
    probeInFlightRef.current = true;
    setBusy(true);
    setProbe(null);
    setProbing(args.name);
    try {
      const res = await api.mcpProbe(probeParams(args));
      setProbe(describeProbeResult(res));
    } catch (e) {
      setProbe({ ok: false, kind: "unknown", textKey: "manage.mcp.probe.unknown", params: { detail: (e as Error).message } });
    } finally {
      probeInFlightRef.current = false;
      setProbing(null);
      setBusy(false);
    }
  };

  /** Tests the unsaved form values directly (nothing is written to mcp.json). */
  const testForm = async () => {
    if (probeInFlightRef.current) return;
    probeInFlightRef.current = true;
    setBusy(true);
    setFormProbe(null);
    setFormProbing(true);
    try {
      const { payload, error } = buildMcpAddPayload(form);
      if (!payload) {
        setFormProbe({
          ok: false,
          kind: "format",
          textKey: "manage.mcp.probe.formInvalid",
          params: { detail: error && "text" in error ? error.text : t(error?.key ?? "manage.mcp.commandOrUrl") },
        });
        return;
      }
      const res = await api.mcpProbe({
        command: payload.command,
        args: payload.args,
        url: payload.url,
        env: payload.env,
        headers: payload.headers,
        cwd: payload.cwd,
      });
      setFormProbe(describeProbeResult(res));
    } catch (e) {
      setFormProbe({ ok: false, kind: "unknown", textKey: "manage.mcp.probe.unknown", params: { detail: (e as Error).message } });
    } finally {
      probeInFlightRef.current = false;
      setFormProbing(false);
      setBusy(false);
    }
  };

  /**
   * The status line of the plugin's session-level row.
   *
   * pi never listed this server, so there is no pi state word to show: the
   * row says what the plugin knows — registered in a session, waiting for
   * one, or failed (with the reason the extension reported).
   */
  const sessionStatus = (s: McpServerInfo): string => {
    if (s.enabled === false) return t("manage.mcp.sessionDisabled");
    const state = String(s.state ?? "");
    if (state === "connected") return t("manage.mcp.sessionActive");
    if (state === "error") {
      // Edge E: a broken registration extension explains itself through the
      // hint (already translated) — the raw reason is technical, so it goes
      // into the details rather than into the sentence.
      const detail = typeof s.error === "string" ? s.error : "";
      const hint = sessionHintKey(s);
      if (hint) return t("manage.mcp.sessionFailed", { detail: t(hint) });
      return detail
        ? t("manage.mcp.sessionFailed", { detail })
        : t("manage.mcp.sessionFailed", { detail: t("manage.mcp.sessionUnknownError") });
    }
    // The IDE's own MCP server is off: the registration survives and comes
    // back by itself, so the row must not read as "waiting for a session" —
    // that is a different state and sent the user looking in the wrong place.
    if (state === "unavailable") return t("manage.mcp.sessionUnavailable");
    return t("manage.mcp.sessionPending");
  };

  /** Loads one server's tool catalog; the saved entry is probed by name+scope. */
  const loadTools = async (args: { name: string; scope: string; url?: string; exposure?: string }) => {
    // Collapse is pure UI: never blocked by a running probe, never spawns one.
    if (toolCatalogOpen[args.name]) {
      setToolCatalogOpen((cur) => {
        const next = { ...cur };
        delete next[args.name];
        return next;
      });
      return;
    }
    if (toolInFlightRef.current || probeInFlightRef.current || opInFlightRef.current) return;
    if (args.scope === "session" && (!args.url || args.url.trim() === "")) return;
    toolInFlightRef.current = true;
    setProbe(null);
    setToolCatalogOpen((cur) => ({ ...cur, [args.name]: true }));
    setToolBusy(args.name);
    try {
      const res = await api.mcpTools({
        name: args.name,
        scope: args.scope,
        url: args.url,
        exposure: args.exposure,
      });
      setToolCatalogs((cur) => ({ ...cur, [args.name]: res }));
    } catch (e) {
      setToolCatalogs((cur) => ({
        ...cur,
        [args.name]: { ok: false, error: (e as Error).message } as McpToolsResult,
      }));
    } finally {
      toolInFlightRef.current = false;
      setToolBusy(null);
    }
  };

  /** Closes the edit form and forgets everything typed into it. */
  const closeEdit = () => {
    setEditing(null);
    setEditEntry(null);
    setEditForm(null);
    setEditProbe(null);
    setEditLoading(false);
  };

  /**
   * Opens one row's edit form.
   *
   * The values come from the backend, not from the list: `pi mcp list` reports
   * state and tools, never command/args/env, and only the file holds those.
   */
  const openEdit = async (args: { name: string; scope: string }) => {
    setEditing(args);
    setEditEntry(null);
    setEditForm(null);
    setEditProbe(null);
    setEditLoading(true);
    setOutcome(null);
    setNotice(null);
    try {
      const res = await api.mcpGet(args);
      // A refusal (no such server in that file, or a broken mcp.json) has to
      // say why; only a successful answer can be judged for "editable".
      if (!res.ok) {
        setEditing(null);
        setOutcome({ ok: false, error: t("manage.mcp.loadFailed", { name: args.name, detail: res.error || t("manage.mcp.stateError") }) });
        return;
      }
      const entry = res.entry;
      // An override row defines no server of its own, so there is nothing to
      // edit: say where the real definition lives instead of a dead form.
      const defines = (entry as { definesServer?: boolean } | undefined)?.definesServer;
      if (!entry || defines === false) {
        setEditing(null);
        setNotice(t("manage.mcp.overrideReadonly"));
        return;
      }
      setEditEntry(entry);
      setEditForm(mcpEntryToForm(entry));
    } catch (e) {
      setEditing(null);
      setOutcome({ ok: false, error: t("manage.mcp.loadFailed", { name: args.name, detail: (e as Error).message }) });
    } finally {
      setEditLoading(false);
    }
  };

  /** Saves the edit form. A refusal or a failed write leaves the file alone. */
  const saveEdit = async () => {
    if (!editing || !editEntry || !editForm) return;
    const { payload, error } = buildMcpEditPayload(editForm, editEntry);
    if (!payload) {
      // Same two shapes as the add form: a translation key, or parser text
      // that already names the offending line.
      const detail = error && "text" in error ? error.text : bannerT(error?.key ?? "manage.mcp.commandOrUrl");
      setOutcome({ ok: false, error: t("manage.mcp.saveFailed", { detail }) });
      return;
    }
    setBusy(true);
    setOutcome(null);
    setNotice(null);
    setProbe(null);
    try {
      const res = await api.mcpUpdate({ ...payload, scope: editing.scope });
      if (!res.ok) {
        setOutcome({ ok: false, error: t("manage.mcp.saveFailed", { detail: res.error || t("manage.mcp.stateError") }) });
        // Keep the form open with what was typed: the file is unchanged and
        // the user fixes the problem in place.
        await refresh();
        return;
      }
      closeEdit();
      setOutcome({ ok: true, output: t("manage.mcp.saved", { name: editing.name }) });
      await refresh();
    } catch (e) {
      setOutcome({ ok: false, error: t("manage.mcp.saveFailed", { detail: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };

  /** Tests the unsaved edit-form values; nothing is written. */
  const testEditForm = async () => {
    if (!editForm) return;
    setBusy(true);
    setEditProbe(null);
    setEditProbing(true);
    try {
      const { payload, error } = buildMcpEditPayload(editForm, editEntry ?? { name: "", scope: "" });
      if (!payload) {
        setEditProbe({
          ok: false,
          kind: "format",
          textKey: "manage.mcp.probe.formInvalid",
          params: { detail: error && "text" in error ? error.text : t(error?.key ?? "manage.mcp.commandOrUrl") },
        });
        return;
      }
      const res = await api.mcpProbe({
        command: payload.command,
        args: payload.args,
        url: payload.url,
        env: payload.env,
        headers: payload.headers,
        cwd: payload.cwd,
      });
      setEditProbe(describeProbeResult(res));
    } catch (e) {
      setEditProbe({ ok: false, kind: "unknown", textKey: "manage.mcp.probe.unknown", params: { detail: (e as Error).message } });
    } finally {
      setEditProbing(false);
      setBusy(false);
    }
  };

  const submit = async () => {
    if (opInFlightRef.current) return;
    const { payload, error } = buildMcpAddPayload(form);
    if (!payload) {
      // A field-level refusal carries a translation key; a bad line carries
      // text that already names the offending line — translating it would
      // throw the evidence away.
      setOutcome({ ok: false, error: error && "text" in error ? error.text : bannerT(error?.key ?? "manage.mcp.protocolRequired") });
      return;
    }
    // `pi mcp add` writes the user-level file and replaces the whole entry, so
    // a name that file already defines would silently drop the stored OAuth
    // credentials, the enabled state, `timeout` and `toolExposure`. Refuse
    // before anything is written and send the user to Edit, which rewrites only
    // the form's fields (R8). A session row blocks for another reason and has
    // no Edit to offer, so it gets its own wording.
    const clash = mcpNameClash(servers, payload.name);
    if (clash) {
      setOutcome({
        ok: false,
        error: bannerT(
          clash.kind === "session" ? "manage.mcp.addDuplicateSession" : "manage.mcp.addDuplicate",
          { name: payload.name },
        ),
      });
      // The form stays open with what was typed: nothing was written and the
      // user fixes the name (or closes the form and edits the row) in place.
      return;
    }
    await act(() => api.mcpAdd(payload));
    setShowForm(false);
    setForm({ name: "", protocol: "", command: "", args: "", url: "", cwd: "", headers: "", env: "", description: "", exposure: "" });
  };

  // One heavy operation at a time in this panel: while any CLI/probe/list is
  // in flight, all mutating and probing buttons stay inert (plus ref guards).
  const anyBusy = busy || probing !== null || toolBusy !== null || formProbing || editProbing;

  return (
    <div data-testid="mcp-panel">
      <OutcomeBanner outcome={outcome} />
      {probe ? (
        <div className={`outcome-banner ${probe.ok ? "outcome-ok" : "outcome-fail"}`} data-testid="mcp-probe-result" data-probe-kind={probe.kind}>
          {probe.ok ? "✓ " : "✗ "}
          {bannerT(probe.textKey, probe.params)}
        </div>
      ) : null}
      {notice ? (
        <div className="panel-note" data-testid="mcp-notice">
          {notice}
        </div>
      ) : null}
      {sessionState ? (
        <div
          className={`panel-note mcp-auto-state mcp-auto-${sessionState}`}
          data-testid="mcp-auto-state"
          data-state={sessionState}
        >
          {/* The key is assembled from the state, so it goes through the
              widened translator — react-i18next types t() as a literal union. */}
          {bannerT(`manage.mcp.auto${sessionState.charAt(0).toUpperCase()}${sessionState.slice(1)}`)}
          {/* No port yet is not a silent failure: say which of the two
              reasons applies, and that it recovers by itself. */}
          {sessionHint ? (
            <span className="mcp-auto-hint" data-testid="mcp-auto-hint">
              {t(sessionHint)}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="panel-toolbar">
        <button
          className="btn"
          data-testid="mcp-refresh"
          onClick={() => {
            void api.mcpSessionState()
              .then((res) => {
                if (res.ok) applySessionEntry(res.session);
              })
              .catch(() => {});
            void refresh();
          }}
          disabled={anyBusy}
        >
          {t("manage.mcp.refresh")}
        </button>
        <button className="btn" data-testid="mcp-add-toggle" onClick={() => setShowForm((s) => !s)}>
          {showForm ? t("manage.mcp.cancel") : t("manage.mcp.addServer")}
        </button>
      </div>

      {showForm ? (
        <div className="panel-section mcp-add-section" data-testid="mcp-add-form">
          <div className="panel-section-title">{t("manage.mcp.addServerTitle")}</div>
          {/* Protocol first: it decides which transport fields show (US2). */}
          <select
            className="select"
            data-testid="mcp-add-protocol"
            value={form.protocol}
            onChange={(e) => setForm({ ...form, protocol: e.target.value as McpProtocol })}
          >
            <option value="">{t("manage.mcp.protocol.pick")}</option>
            <option value="stdio">{t("manage.mcp.protocol.stdio")}</option>
            <option value="http">{t("manage.mcp.protocol.http")}</option>
          </select>
          <input
            className="select"
            data-testid="mcp-add-name"
            data-required="true"
            placeholder={t("manage.mcp.ph.name")}
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          {isFieldVisible(form.protocol, "command") ? (
            <input
              className="select"
              data-testid="mcp-add-command"
              data-required={String(isFieldRequired(form.protocol, "command"))}
              placeholder={t("manage.mcp.ph.command")}
              value={form.command}
              onChange={(e) => setForm({ ...form, command: e.target.value })}
            />
          ) : null}
          {isFieldVisible(form.protocol, "args") ? (
            <input
              className="select"
              data-testid="mcp-add-args"
              placeholder={t("manage.mcp.ph.args")}
              value={form.args}
              onChange={(e) => setForm({ ...form, args: e.target.value })}
            />
          ) : null}
          {isFieldVisible(form.protocol, "url") ? (
            <input
              className="select"
              data-testid="mcp-add-url"
              data-required={String(isFieldRequired(form.protocol, "url"))}
              placeholder={t("manage.mcp.ph.url")}
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
            />
          ) : null}
          {isFieldVisible(form.protocol, "cwd") ? (
            <input
              className="select"
              data-testid="mcp-add-cwd"
              placeholder={t("manage.mcp.ph.cwd")}
              value={form.cwd}
              onChange={(e) => setForm({ ...form, cwd: e.target.value })}
            />
          ) : null}
          <select
            className="select"
            data-testid="mcp-add-exposure"
            value={form.exposure || "deferred"}
            onChange={(e) => setForm({ ...form, exposure: e.target.value })}
          >
            <option value="">{t("manage.mcp.exposureDefault", { default: "deferred" })}</option>
            <option value="deferred">{t("manage.mcp.exposure.deferred")}</option>
            <option value="direct">{t("manage.mcp.exposure.direct")}</option>
            <option value="hidden">{t("manage.mcp.exposure.hidden")}</option>
          </select>
          <div className="panel-hint" data-testid="mcp-exposure-hint">
            {t("manage.mcp.exposureHint")}
          </div>
          <input
            className="select"
            placeholder={t("manage.mcp.ph.description")}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          {isFieldVisible(form.protocol, "env") ? (
            <textarea
              className="select"
              rows={2}
              data-testid="mcp-add-env"
              placeholder={t("manage.mcp.ph.env")}
              value={form.env}
              onChange={(e) => setForm({ ...form, env: e.target.value })}
            />
          ) : null}
          {isFieldVisible(form.protocol, "headers") ? (
            <textarea
              className="select"
              rows={2}
              data-testid="mcp-add-headers"
              placeholder={t("manage.mcp.ph.headers")}
              value={form.headers}
              onChange={(e) => setForm({ ...form, headers: e.target.value })}
            />
          ) : null}
          <div className="panel-form-actions">
            <button className="btn btn-send" data-testid="mcp-add-submit" onClick={() => void submit()} disabled={anyBusy}>
              {t("manage.mcp.add")}
            </button>
            <button className="btn" data-testid="mcp-probe-form" onClick={() => void testForm()} disabled={anyBusy}>
              {formProbing ? t("manage.mcp.probe.testing") : t("manage.mcp.probe.runForm")}
            </button>
          </div>
          {formProbe ? (
            <div
              className={`outcome-banner ${formProbe.ok ? "outcome-ok" : "outcome-fail"}`}
              data-testid="mcp-probe-form-result"
              data-probe-kind={formProbe.kind}
            >
              {formProbe.ok ? "✓ " : "✗ "}
              {bannerT(formProbe.textKey, formProbe.params)}
            </div>
          ) : null}
        </div>
      ) : null}

      {showsLoadingState(loading) ? (
        <div className="panel-loading" data-testid="mcp-loading">
          <span className="panel-loading-spinner" aria-hidden="true" />
          {t("manage.mcp.loading")}
        </div>
      ) : null}
      {showsEmptyState(loading, servers.length) && !showForm ? (
        <div className="panel-empty" data-testid="mcp-empty">
          {t("manage.mcp.empty")}
        </div>
      ) : null}

      {servers.map((s, i) => {
        const name = String(s.name ?? `server-${i}`);
        const enabled = s.enabled !== false;
        // The plugin's own session-level server (spec 20261211-145322): it is
        // registered at runtime and lives in no config file, so its row is
        // read-only — no removal, no disable, no sign-in.
        const session = isSessionServer(s);
        const actions = rowActions(s);
        // pi calls the user-level file "global"; the badge says "user" because
        // that is the layer the spec talks about. The value sent back to the
        // bridge stays pi's own word — that is what PiMcpConfig accepts, and
        // translating it on the way out made every write fail as "unknown scope".
        const scope = s.scope === "project" ? "project" : "global";
        const tag = scopeTag(s);
        const scopeLabel = tag === "session"
          ? t("manage.mcp.scopeSession")
          : tag === "project"
            ? t("manage.mcp.scopeProject")
            : t("manage.mcp.scopeUser");
        return (
          <React.Fragment key={name + i}>
          <div
            className={`panel-row ${enabled ? "" : "mcp-row-disabled"}`}
            data-testid="mcp-server-row"
            data-enabled={enabled ? "true" : "false"}
          >
            <div className="panel-row-main">
              <span className="panel-row-title">
                {name}
                <span
                  className="scope-tag"
                  data-testid={`mcp-scope-${name}`}
                  data-inert="false"
                  title={
                    tag === "session"
                      ? t("manage.mcp.scopeSessionTitle")
                      : tag === "project"
                        ? t("manage.mcp.scopeProjectTitle")
                        : t("manage.mcp.scopeUserTitle")
                  }
                >
                  {scopeLabel}
                </span>
              </span>
              <span className="panel-row-sub">
                {session
                  ? sessionStatus(s)
                  : enabled
                    ? [
                        s.state ? String(s.state) : "",
                        // pi mcp list reports the tools array, not toolCount —
                        // reading the missing key is why the count never showed.
                        // Only a connected server's count means anything: a
                        // failed one carries an empty array, and "0 tools" would
                        // hide the real reason (US6 scenario 2).
                        s.state === "connected" && Array.isArray(s.tools)
                          ? t("manage.mcp.toolCount", { count: s.tools.length })
                          : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : t("manage.mcp.disabledKept")}
                {s.override ? ` ${t("manage.mcp.overridden")}` : ""}
              </span>
              {/* pi mcp list reports the transport it resolved (command + args,
                  or the URL). Showing it is what makes an edit visible in the
                  list after a save — the row otherwise carries no parameters. */}
              {!session && typeof s.transport === "string" && s.transport.trim() !== "" ? (
                <span className="panel-row-sub mcp-transport" data-testid={`mcp-transport-${name}`}>
                  {s.transport}
                </span>
              ) : null}
            </div>
            <div className="panel-row-actions">
              {/* The session-level row offers only the two read-only probes:
                  every write action (toggle / sign-in / remove) belongs to
                  the IDE's switch, not to this panel (FR-016). */}
              {actions.toggle ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`${enabled ? t("manage.mcp.disable") : t("manage.mcp.enable")} ${name}`}
                  className={`btn mcp-toggle ${enabled ? "mcp-toggle-on" : "mcp-toggle-off"}`}
                  data-testid={`mcp-toggle-${name}`}
                  disabled={anyBusy || (session && sessionToggleLocked(s))}
                  title={
                    session && sessionToggleLocked(s)
                      ? t("manage.mcp.sessionHint.ideOff")
                      : undefined
                  }
                  onClick={() => void toggle({ name, scope: session ? "session" : scope, enabled: !enabled, wasConnected: s.state === "connected" })}
                >
                  {enabled ? t("manage.mcp.enabled") : t("manage.mcp.disabled")}
                </button>
              ) : null}
              {actions.probe ? (
                <button
                  className="btn"
                  data-testid={`mcp-probe-${name}`}
                  onClick={() => void testRow({ name, scope: session ? "session" : scope, url: session ? s.url : undefined })}
                  disabled={anyBusy || (session && sessionProbeDisabled(s))}
                  title={
                    session && s.ideAvailable === false
                      ? t("manage.mcp.sessionHint.ideOff")
                      : t("manage.mcp.probe.title")
                  }
                >
                  {probing === name ? t("manage.mcp.probe.testing") : t("manage.mcp.probe.run")}
                </button>
              ) : null}
              {actions.tools ? (
                <button
                  className="btn"
                  data-testid={`mcp-tools-${name}`}
                  onClick={() => void loadTools({
                    name,
                    scope: session ? "session" : scope,
                    url: session ? s.url : undefined,
                    exposure: session ? s.exposure : undefined,
                  })}
                  disabled={anyBusy || (session && sessionProbeDisabled(s))}
                  title={toolCatalogOpen[name] ? t("manage.mcp.hideToolsTitle") : t("manage.mcp.viewToolsTitle")}
                >
                  {toolBusy === name
                    ? t("manage.mcp.loadingTools")
                    : toolCatalogOpen[name]
                      ? t("manage.mcp.collapseCatalog")
                      : t("manage.mcp.viewTools")}
                </button>
              ) : null}
              {actions.login ? (
                <button
                  className="btn"
                  onClick={() => void act(() => api.mcpLogin({ name }))}
                  title={t("manage.mcp.loginTitle")}
                  disabled={!enabled || anyBusy}
                >
                  {t("manage.mcp.login")}
                </button>
              ) : null}
              {actions.logout ? (
                <button className="btn" onClick={() => void act(() => api.mcpLogout({ name }))} disabled={!enabled || anyBusy}>
                  {t("manage.mcp.logout")}
                </button>
              ) : null}
              {actions.edit ? (
                <button
                  className="btn"
                  data-testid={`mcp-edit-${name}`}
                  onClick={() => void openEdit({ name, scope })}
                  disabled={anyBusy}
                  title={t("manage.mcp.editTitleTitle")}
                >
                  {t("manage.mcp.edit")}
                </button>
              ) : null}
              {actions.remove ? (
                <button
                  className="btn btn-abort"
                  data-testid={`mcp-remove-${name}`}
                  onClick={() => void act(() => api.mcpRemove(removeParams({ name, scope })))}
                  disabled={anyBusy}
                >
                  {t("manage.mcp.remove")}
                </button>
              ) : null}
              {session ? (
                <span className="panel-hint" data-testid={`mcp-readonly-${name}`}>
                  {t("manage.mcp.sessionReadonly")}
                </span>
              ) : null}
            </div>
          </div>
          {editing && editing.name === name && editing.scope === (session ? "session" : scope) ? (
            <div className="panel-section mcp-add-section mcp-edit-section" data-testid="mcp-edit-form">
              <div className="panel-section-title">{t("manage.mcp.editTitle", { name })}</div>
              {editLoading || !editForm ? (
                <div className="panel-loading" data-testid="mcp-edit-loading">
                  <span className="panel-loading-spinner" aria-hidden="true" />
                  {t("manage.mcp.loading")}
                </div>
              ) : (
                <>
                  <select
                    className="select"
                    data-testid="mcp-edit-protocol"
                    value={editForm.protocol}
                    onChange={(e) => setEditForm({ ...editForm, protocol: e.target.value as McpProtocol })}
                  >
                    <option value="">{t("manage.mcp.protocol.pick")}</option>
                    <option value="stdio">{t("manage.mcp.protocol.stdio")}</option>
                    <option value="http">{t("manage.mcp.protocol.http")}</option>
                  </select>
                  {/* The name is shown, never edited: pi has no rename, and
                      OAuth credentials are keyed by name + URL. */}
                  <input
                    className="select"
                    data-testid="mcp-edit-name"
                    value={editForm.name}
                    disabled
                    readOnly
                    title={t("manage.mcp.nameReadonlyTitle")}
                  />
                  {isFieldVisible(editForm.protocol, "command") ? (
                    <input
                      className="select"
                      data-testid="mcp-edit-command"
                      data-required={String(isFieldRequired(editForm.protocol, "command"))}
                      placeholder={t("manage.mcp.ph.command")}
                      value={editForm.command}
                      onChange={(e) => setEditForm({ ...editForm, command: e.target.value })}
                    />
                  ) : null}
                  {isFieldVisible(editForm.protocol, "args") ? (
                    <input
                      className="select"
                      data-testid="mcp-edit-args"
                      placeholder={t("manage.mcp.ph.args")}
                      value={editForm.args}
                      onChange={(e) => setEditForm({ ...editForm, args: e.target.value })}
                    />
                  ) : null}
                  {isFieldVisible(editForm.protocol, "url") ? (
                    <input
                      className="select"
                      data-testid="mcp-edit-url"
                      data-required={String(isFieldRequired(editForm.protocol, "url"))}
                      placeholder={t("manage.mcp.ph.url")}
                      value={editForm.url}
                      onChange={(e) => setEditForm({ ...editForm, url: e.target.value })}
                    />
                  ) : null}
                  {isFieldVisible(editForm.protocol, "cwd") ? (
                    <input
                      className="select"
                      data-testid="mcp-edit-cwd"
                      placeholder={t("manage.mcp.ph.cwd")}
                      value={editForm.cwd}
                      onChange={(e) => setEditForm({ ...editForm, cwd: e.target.value })}
                    />
                  ) : null}
                  <select
                    className="select"
                    data-testid="mcp-edit-exposure"
                    value={editForm.exposure}
                    onChange={(e) => setEditForm({ ...editForm, exposure: e.target.value })}
                  >
                    <option value="">{t("manage.mcp.exposureDefault", { default: "deferred" })}</option>
                    <option value="deferred">{t("manage.mcp.exposure.deferred")}</option>
                    <option value="direct">{t("manage.mcp.exposure.direct")}</option>
                    <option value="hidden">{t("manage.mcp.exposure.hidden")}</option>
                  </select>
                  <div className="panel-hint" data-testid="mcp-edit-exposure-hint">
                    {t("manage.mcp.exposureHint")}
                  </div>
                  <input
                    className="select"
                    data-testid="mcp-edit-description"
                    placeholder={t("manage.mcp.ph.description")}
                    value={editForm.description}
                    onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                  />
                  {isFieldVisible(editForm.protocol, "env") ? (
                    <textarea
                      className="select"
                      rows={2}
                      data-testid="mcp-edit-env"
                      placeholder={t("manage.mcp.ph.env")}
                      value={editForm.env}
                      onChange={(e) => setEditForm({ ...editForm, env: e.target.value })}
                    />
                  ) : null}
                  {isFieldVisible(editForm.protocol, "headers") ? (
                    <textarea
                      className="select"
                      rows={2}
                      data-testid="mcp-edit-headers"
                      placeholder={t("manage.mcp.ph.headers")}
                      value={editForm.headers}
                      onChange={(e) => setEditForm({ ...editForm, headers: e.target.value })}
                    />
                  ) : null}
                  <div className="panel-hint mcp-edit-keeps" data-testid="mcp-edit-keeps">
                    {t("manage.mcp.editKeeps")}
                  </div>
                  <div className="panel-form-actions">
                    <button className="btn btn-send" data-testid="mcp-edit-save" onClick={() => void saveEdit()} disabled={busy}>
                      {t("manage.mcp.save")}
                    </button>
                    <button className="btn" data-testid="mcp-edit-cancel" onClick={() => closeEdit()}>
                      {t("manage.mcp.cancel")}
                    </button>
                    <button className="btn" data-testid="mcp-edit-probe" onClick={() => void testEditForm()} disabled={editProbing || busy}>
                      {editProbing ? t("manage.mcp.probe.testing") : t("manage.mcp.probe.runForm")}
                    </button>
                  </div>
                  {editProbe ? (
                    <div
                      className={`outcome-banner ${editProbe.ok ? "outcome-ok" : "outcome-fail"}`}
                      data-testid="mcp-edit-probe-result"
                      data-probe-kind={editProbe.kind}
                    >
                      {editProbe.ok ? "✓ " : "✗ "}
                      {bannerT(editProbe.textKey, editProbe.params)}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
          {toolCatalogOpen[name] && toolCatalogs[name] ? (
            <McpToolCatalog result={toolCatalogs[name]} t={bannerT} />
          ) : null}
          </React.Fragment>
        );
      })}

      {result?.text ? <pre className="panel-raw">{result.text}</pre> : null}
      {result?.raw?.note ? (
        <div className="panel-note" data-testid="mcp-note">
          {result.raw.note}
        </div>
      ) : null}
    </div>
  );
}
