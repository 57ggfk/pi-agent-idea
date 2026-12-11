import React, { useCallback, useEffect, useState } from "react";
import { OutcomeBanner } from "../ManageView";
import type { manageApi, McpListResult, McpServerInfo, McpToolsResult } from "../../manage";
import { useT } from "../../i18n/useT";
import { buildMcpAddPayload, type McpAddForm } from "../../lib/mcpAddForm";
import { isFieldRequired, isFieldVisible, type McpProtocol } from "../../lib/mcpProtocol";
import { isSessionServer, rowActions, scopeTag, showsEmptyState, showsLoadingState } from "../../lib/mcpPanelStates";
import { describeProbeResult, type ProbeLine } from "../../lib/mcpProbe";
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
    setBusy(true);
    setLoading(true);
    // A list refresh means the user is looking at fresh data: a probe banner
    // left over from the previous list (or the previous add attempt) reads as
    // if it described the servers now on screen. It does not — drop it.
    setProbe(null);
    try {
      setResult(await api.mcpList());
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
      setBusy(false);
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const servers = result?.raw?.servers ?? [];

  const act = async (action: Promise<{ ok: boolean; error?: string; output?: string }>) => {
    setBusy(true);
    setOutcome(null);
    setNotice(null);
    setProbe(null);
    try {
      const res = await action;
      setOutcome(res);
      await refresh();
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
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
      } else if (res.warning) {
        setNotice(res.warning);
      } else if (!args.enabled && args.wasConnected) {
        setNotice(t("manage.mcp.offNextSession", { name: args.name }));
      }
      await refresh();
    } catch (e) {
      setOutcome({ ok: false, error: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  /**
   * Tests a saved server by name — the backend reads its config from
   * mcp.json, so the payload carries no secrets across the bridge twice.
   */
  const testRow = async (args: { name: string; command?: string; url?: string }) => {
    setBusy(true);
    setProbe(null);
    setProbing(args.name);
    try {
      const res = await api.mcpProbe({ name: args.name, command: args.command, url: args.url });
      setProbe(describeProbeResult(res));
    } catch (e) {
      setProbe({ ok: false, kind: "unknown", textKey: "manage.mcp.probe.unknown", params: { detail: (e as Error).message } });
    } finally {
      setProbing(null);
      setBusy(false);
    }
  };

  /** Tests the unsaved form values directly (nothing is written to mcp.json). */
  const testForm = async () => {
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
    const state = String(s.state ?? "");
    if (state === "connected") return t("manage.mcp.sessionActive");
    if (state === "error") {
      const detail = typeof s.error === "string" ? s.error : "";
      return detail
        ? t("manage.mcp.sessionFailed", { detail })
        : t("manage.mcp.sessionFailed", { detail: t("manage.mcp.sessionUnknownError") });
    }
    return t("manage.mcp.sessionPending");
  };

  /** Loads one server's tool catalog; the saved entry is probed by name+scope. */
  const loadTools = async (args: { name: string; scope: string; url?: string; exposure?: string }) => {
    // The catalog has its own failure banner now; a probe banner left from
    // the previous click would be read as this click's result.
    setProbe(null);
    // Collapsed: drop the cached result with the view (the row stays; the
    // catalog is fetched again on the next open).
    if (toolCatalogOpen[args.name]) {
      setToolCatalogOpen((cur) => {
        const next = { ...cur };
        delete next[args.name];
        return next;
      });
      return;
    }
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
      setToolBusy(null);
    }
  };

  const submit = async () => {
    const { payload, error } = buildMcpAddPayload(form);
    if (!payload) {
      // A field-level refusal carries a translation key; a bad line carries
      // text that already names the offending line — translating it would
      // throw the evidence away.
      setOutcome({ ok: false, error: error && "text" in error ? error.text : bannerT(error?.key ?? "manage.mcp.protocolRequired") });
      return;
    }
    await act(api.mcpAdd(payload));
    setShowForm(false);
    setForm({ name: "", protocol: "", command: "", args: "", url: "", cwd: "", headers: "", env: "", description: "", exposure: "" });
  };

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
      <div className="panel-toolbar">
        <button className="btn" data-testid="mcp-refresh" onClick={() => void refresh()} disabled={busy}>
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
            <option value="">${t("manage.mcp.protocol.pick")}</option>
            <option value="stdio">${t("manage.mcp.protocol.stdio")}</option>
            <option value="http">${t("manage.mcp.protocol.http")}</option>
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
            <button className="btn btn-send" data-testid="mcp-add-submit" onClick={() => void submit()}>
              {t("manage.mcp.add")}
            </button>
            <button className="btn" data-testid="mcp-probe-form" onClick={() => void testForm()} disabled={formProbing}>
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
                  disabled={busy}
                  onClick={() => void toggle({ name, scope, enabled: !enabled, wasConnected: s.state === "connected" })}
                >
                  {enabled ? t("manage.mcp.enabled") : t("manage.mcp.disabled")}
                </button>
              ) : null}
              {actions.probe ? (
                <button
                  className="btn"
                  data-testid={`mcp-probe-${name}`}
                  onClick={() => void testRow({ name, url: session ? s.url : undefined })}
                  disabled={busy || probing !== null}
                  title={t("manage.mcp.probe.title")}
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
                  disabled={busy || toolBusy !== null}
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
                  onClick={() => void act(api.mcpLogin({ name }))}
                  title={t("manage.mcp.loginTitle")}
                  disabled={!enabled}
                >
                  {t("manage.mcp.login")}
                </button>
              ) : null}
              {actions.logout ? (
                <button className="btn" onClick={() => void act(api.mcpLogout({ name }))} disabled={!enabled}>
                  {t("manage.mcp.logout")}
                </button>
              ) : null}
              {actions.remove ? (
                <button
                  className="btn btn-abort"
                  data-testid={`mcp-remove-${name}`}
                  onClick={() => void act(api.mcpRemove({ name }))}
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
