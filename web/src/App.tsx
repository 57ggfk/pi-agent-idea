import { Component, useEffect, useMemo, type ReactNode } from "react";
import { usePiStore } from "./store/store";
import { outlineEntries } from "./lib/outline";
import { useT } from "./i18n/useT";
import { i18n } from "./i18n";
import MessageList from "./components/MessageList";
import Composer from "./components/Composer";
import SetupCard from "./components/SetupCard";
import QueueBar, { QueueDiscardBanner } from "./components/QueueBar";
import SwitchRetryBar from "./components/SwitchRetryBar";
import ApprovalCard from "./components/ApprovalCard";
import StatusBar from "./components/StatusBar";
import SessionsView from "./components/SessionsView";
import ManageView from "./components/ManageView";
import ConfirmDialog from "./components/ConfirmDialog";
import SessionOutline from "./components/SessionOutline";
import SessionSearch from "./components/SessionSearch";
import StatusPanel from "./components/StatusPanel";
import Icon, { IconSprite } from "./components/Icon";
import TooltipHost, { tip } from "./components/Tooltip";
import { requestRepaint } from "./lib/repaint";
import ProviderSetupCard from "./components/ProviderSetupCard";
import ImagePreview from "./components/ImagePreview";
import ReadingPreview from "./components/ReadingPreview";
import SelectionToolbar from "./components/SelectionToolbar";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a render crash from blanking the whole JCEF tool window. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("UI crashed", error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="error-boundary" data-testid="error-boundary">
          {/* Class component: no hook — the module-level i18n instance is
              already initialized by the time a crash can render. */}
          <div className="error-title">{i18n.t("app.crashed")}</div>
          <pre className="error-detail">{String(this.state.error.message ?? this.state.error)}</pre>
          <button className="btn" onClick={() => location.reload()}>
            {i18n.t("common.retry")}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const init = usePiStore((s) => s.init);
  const ready = usePiStore((s) => s.ready);
  const tab = usePiStore((s) => s.tab);
  const setTab = usePiStore((s) => s.setTab);
  const items = usePiStore((s) => s.items);
  const toggleOutline = usePiStore((s) => s.toggleOutline);
  // Toolbar button toggles the search bar: a second click must close it.
  const toggleSearch = usePiStore((s) => s.toggleSearch);
  const toggleStatusPanel = usePiStore((s) => s.toggleStatusPanel);
  const newSession = usePiStore((s) => s.newSession);
  const isStreaming = usePiStore((s) => s.isStreaming);
  const setupGate = usePiStore((s) => s.setupGate);
  const detectSetup = usePiStore((s) => s.detectSetup);
  const providerStep = usePiStore((s) => s.providerStep);
  const { t } = useT();
  // The outline entry is hidden while the session has no user messages
  // (spec 006 FR-003) — a button that cannot do anything is noise.
  const userCount = useMemo(() => outlineEntries(items).length, [items]);

  useEffect(() => {
    void init();
  }, [init]);

  // 012 US4 (T122): while detection says pi is missing, the tool window is
  // the setup guide — tabs, chat, sessions, manage, the status bar, the
  // composer and the confirm dialog are NOT MOUNTED (asserted with
  // toHaveCount(0)). A failed detection never locks the UI (fallback below).
  const setupRequired = ready && setupGate.state === "ready" && setupGate.needsSetup;
  if (setupRequired) {
    return (
      <ErrorBoundary>
        <IconSprite />
        <TooltipHost />
        <div className="app setup-gate">
          <SetupCard />
        </div>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <IconSprite />
      <TooltipHost />
      {!ready ? (
        <div className="loading">{t("app.loading")}</div>
      ) : (
        <div className="app">
          {providerStep === "offered" ? <ProviderSetupCard /> : null}
          {setupGate.state === "error" ? (
            <div className="setup-gate-error" data-testid="setup-gate-error">
              <span>{t("setup.detectFailed", { msg: setupGate.error ?? "" })}</span>
              <button className="btn" data-testid="setup-gate-retry" onClick={() => void detectSetup(true)}>
                {t("common.retry")}
              </button>
            </div>
          ) : null}
          <div className="tabs" role="tablist" aria-label="Pi Agent" data-testid="tabs">
            {(["chat", "sessions", "manage"] as const).map((tabId) => (
              <button
                key={tabId}
                role="tab"
                aria-selected={tab === tabId}
                className={`tab ${tab === tabId ? "tab-active" : ""}`}
                data-testid={`tab-${tabId}`}
                onClick={() => {
                  setTab(tabId);
                  // OSR frame-lag workaround (0.5.4 real-machine find): a
                  // full view swap can leave the previous tab's paint on
                  // screen for seconds — force a fresh JCEF frame. Debounced
                  // since 021 so a switch that swaps the view twice paints once.
                  requestRepaint();
                }}
              >
                {tabId === "chat" ? t("chat.tabs.chat") : tabId === "sessions" ? t("chat.tabs.sessions") : t("chat.tabs.manage")}
              </button>
            ))}
            {tab === "chat" ? (
              <div className="tab-tools">
                {userCount > 0 ? (
                  <button
                    type="button"
                    className="tab-tool-btn"
                    data-testid="outline-btn"
                    aria-label={t("chat.outline.label")}
                    {...tip(t("chat.outline.label"))}
                    onClick={() => toggleOutline()}
                  >
                    <Icon name="list" className="ic-sm" />
                    <span className="btn-lbl">{t("chat.outline.shortLabel")}</span>
                  </button>
                ) : null}
                {/* Status panel (specs/20261128-092912-status-panel FR-001):
                    always present — an empty session still has a run status to
                    show — and deliberately badge-less (D-1 拍板). It sits right
                    of the outline button: both are "look at the session"
                    views, so they read as one group. */}
                <button
                  type="button"
                  className="tab-tool-btn"
                  data-testid="status-panel-btn"
                  aria-label={t("chat.statusPanel.label")}
                  {...tip(t("chat.statusPanel.label"))}
                  onClick={() => toggleStatusPanel()}
                >
                  <Icon name="gauge" className="ic-sm" />
                  <span className="btn-lbl">{t("chat.statusPanel.shortLabel")}</span>
                </button>
                <span className="tab-tools-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="tab-tool-btn"
                  data-testid="search-btn"
                  aria-label={t("chat.search.label")}
                  {...tip(t("chat.search.label"))}
                  onClick={() => toggleSearch()}
                >
                  <Icon name="search" className="ic-sm" />
                  <span className="btn-lbl">{t("chat.search.shortLabel")}</span>
                </button>
                <button
                  type="button"
                  className="tab-tool-btn"
                  data-testid="new-session"
                  aria-label={t("composer.newSession")}
                  {...tip(isStreaming ? t("composer.newSessionStreaming") : t("composer.newSession"))}
                  onClick={() => {
                    // The store owns the confirmation (007 US3): it knows
                    // whether the session is empty, streaming, or has content,
                    // and renders one in-app dialog instead of a native one.
                    void newSession();
                  }}
                >
                  <Icon name="plus" className="ic-sm" />
                  <span className="btn-lbl">{t("composer.newSessionLabel")}</span>
                </button>
              </div>
            ) : null}
          </div>
          <QueueDiscardBanner />
          {/* 026: failed-switch retry — visible on every tab, since a failure
              lands on the session list where chat error items are hidden. */}
          <SwitchRetryBar />
          {tab === "chat" ? (
            <>
              <SetupCard />
              <MessageList />
              <SessionOutline />
              <SessionSearch />
              <StatusPanel />
              <ApprovalCard />
              <QueueBar />
              <Composer />
            </>
          ) : tab === "sessions" ? (
            <SessionsView />
          ) : (
            <ManageView />
          )}
          <StatusBar />
          <ConfirmDialog />
          <ImagePreview />
          <ReadingPreview />
          <SelectionToolbar />
        </div>
      )}
    </ErrorBoundary>
  );
}
