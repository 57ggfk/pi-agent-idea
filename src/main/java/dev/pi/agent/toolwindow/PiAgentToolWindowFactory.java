package dev.pi.agent.toolwindow;

import com.intellij.icons.AllIcons;
import com.intellij.openapi.actionSystem.AnAction;
import com.intellij.openapi.actionSystem.AnActionEvent;
import com.intellij.openapi.diagnostic.Logger;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.ui.Messages;
import com.intellij.openapi.util.Disposer;
import com.intellij.openapi.wm.ToolWindow;
import com.intellij.openapi.wm.ToolWindowFactory;
import com.intellij.openapi.wm.ToolWindowManager;
import com.intellij.openapi.util.Key;
import com.intellij.ui.content.Content;
import com.intellij.ui.content.ContentFactory;
import com.intellij.ui.content.ContentManager;
import com.intellij.ui.content.ContentManagerEvent;
import com.intellij.ui.content.ContentManagerListener;
import dev.pi.agent.ui.PiUiErrorPanel;
import dev.pi.agent.PiAgentBundle;
import dev.pi.agent.bridge.BridgeService;
import dev.pi.agent.process.PiConnectionState;
import dev.pi.agent.process.PiProcessManager;

import javax.swing.JComponent;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/**
 * Deliberately written in Java: {@code ToolWindowFactory} is a Kotlin
 * interface whose default methods were compiled with jvm-default=all upstream,
 * so a Kotlin implementation class would carry compiler-generated forwarders
 * for every default method (getIcon/getAnchor/manage/...). The plugin verifier
 * counts those forwarders as @Internal API usages even though the source
 * overrides nothing; a Java implementation inherits the interface defaults
 * directly and stays clean.
 *
 * <p>The factory also owns the "JCEF is missing" case. It probes by class name
 * (never by touching the types) so a plugin installed into an IDE without the
 * Web Browser component still shows instructions instead of an empty window.
 */
public class PiAgentToolWindowFactory implements ToolWindowFactory {

    private static final Logger LOG = Logger.getInstance(PiAgentToolWindowFactory.class);

    private static final String JCEF_BROWSER = "com.intellij.ui.jcef.JBCefBrowser";
    private static final String JCEF_APP = "com.intellij.ui.jcef.JBCefApp";

    /** 019 D8: at most four pi instances per project (the "+" greys out past this). */
    private static final int MAX_INSTANCES = 4;

    @Override
    public void createToolWindowContent(Project project, ToolWindow toolWindow) {
        // 019 D2: the first Content is the default instance (1).
        createInstanceContent(project, toolWindow, 1);
        toolWindow.getContentManager().addContentManagerListener(new CloseGuard(project));
        // 7: remember which pi instance the user selects, so IDE actions can
        // be routed to it.
        toolWindow.getContentManager().addContentManagerListener(new SelectionTracker(project));
        // 019 D7/D8: the "+" action lives in the tool window header. Pass the
        // project explicitly — title actions do not reliably carry one in their
        // AnActionEvent data context, which used to leave "+" disabled.
        toolWindow.setTitleActions(List.of(new NewInstanceAction(project)));
    }

    /**
     * Builds and installs one instance Content (019 D7). Shared by the initial
     * open and the "+" action; [instanceId] names the pi instance the panel is
     * bound to and is echoed on the tab ({@code Pi N}).
     */
    private void createInstanceContent(Project project, ToolWindow toolWindow, int instanceId) {
        // Reserve the slot before the page starts polling so rapid "+" clicks
        // cannot allocate the same id twice.
        PiProcessManager.getInstance(project).stateOf(instanceId);
        JComponent content = buildContent(project, instanceId);
        Content toolWindowContent = ContentFactory.getInstance().createContent(
                content, "Pi " + instanceId, true);
        toolWindowContent.setCloseable(true);
        // Without this the panel's dispose() never runs and the JCEF browser leaks.
        if (content instanceof PiAgentPanel) {
            Disposer.register(toolWindowContent, (PiAgentPanel) content);
        }
        toolWindow.getContentManager().addContent(toolWindowContent);
        toolWindow.getContentManager().setSelectedContent(toolWindowContent);
    }

    /**
     * 019 D8: the header "+" action. Greys out at [MAX_INSTANCES] live
     * instances; ids are the smallest unused number, so closing Pi 2 and
     * reopening gives Pi 2 again.
     *
     * <p>Both the enabled state and the next id are derived from the ACTUAL
     * Content tabs, not from the process registry: a closed tab can leave a
     * stale slot behind (a late long-poll re-registers listeners for that id),
     * which made {@code liveInstanceIds().size()} stay at 4 forever and left
     * "+" permanently disabled after closing any tab (C3, 2026-11-15).
     */
    private final class NewInstanceAction extends AnAction {
        private final Project project;

        NewInstanceAction(Project project) {
            super(PiAgentBundle.message("toolwindow.new.instance"),
                    PiAgentBundle.message("toolwindow.new.instance.tooltip"), AllIcons.General.Add);
            this.project = project;
        }

        @Override
        public void update(@NotNull AnActionEvent e) {
            ToolWindow toolWindow = toolWindowOf(project);
            e.getPresentation().setEnabled(
                    toolWindow != null
                            && toolWindow.getContentManager().getContentCount() < MAX_INSTANCES);
        }

        @Override
        public void actionPerformed(@NotNull AnActionEvent e) {
            ToolWindow toolWindow = toolWindowOf(project);
            if (toolWindow == null) return;
            createInstanceContent(project, toolWindow, nextInstanceId(toolWindow));
        }
    }

    /**
     * 019 D7: closing a Content stops its pi instance.
     *
     * 12: the confirmation is asked for EVERY close, not only while a run is
     * in flight. The old guard asked only when `isStreaming` was true, so
     * closing an idle instance happened without a word and the conversation
     * in it was lost. The web ConfirmDialog cannot answer here — the page is
     * going away with the Content — so the question is an IDE-native dialog.
     * The question itself now lives in {@link CloseCurrentTabAction} (before removal);
     * this listener only does the post-removal cleanup.
     */
    private final class CloseGuard implements ContentManagerListener {
        private final Project project;

        CloseGuard(Project project) {
            this.project = project;
        }

        @Override
        public void contentRemoved(@NotNull ContentManagerEvent event) {
            Content removed = event.getContent();
            if (!(removed.getComponent() instanceof PiAgentPanel panel)) return;
            if (project.isDisposed()) return;

            int id = panel.getId();
            // Genuine close only — the confirmation already happened in
            // contentRemoveQuery (before removal). The panel owns only browser
            // resources; the process lifecycle is decided here. Every Content
            // owns a pi process — including the default instance 1.
            PiProcessManager.getInstance(project).stopInstance(id);
            BridgeService.getInstance(project).closeInstance(id);
            recreateIfLast(project);
        }

        /**
         * 12 / real-machine: the confirmation runs BEFORE the Content is
         * removed. The platform fires contentRemoveQuery first; a "No" answer
         * consumes the event, so nothing is removed, nothing goes blank and no
         * panel is rebuilt (the old contentRemoved approach disposed the panel
         * first, which produced the "tab vanishes, blank, dialog, full rebuild
         * on No" flash). A drag-reorder never reaches here, so it no longer
         * asks to close. Pattern mirrors CC GUI's ClaudeSDKToolWindow.
         */
        @Override
        public void contentRemoveQuery(@NotNull ContentManagerEvent event) {
            Content content = event.getContent();
            if (!(content.getComponent() instanceof PiAgentPanel)) return;
            if (project.isDisposed()) return;
            int answer = Messages.showYesNoDialog(
                    project,
                    PiAgentBundle.message("toolwindow.close.confirm"),
                    PiAgentBundle.message("toolwindow.close.confirm.title"),
                    Messages.getWarningIcon());
            if (closeOutcome(answer) != CloseOutcome.STOP_INSTANCE) {
                event.consume(); // veto: keep the tab exactly as it was
            }
        }

        /**
         * 046: after an accepted close, if NO Pi Agent Content remains, rebuild
         * one right away through the same creation path as the header "+"
         * (FR-002) — the "closed to empty" tool window is what produced the
         * blank panel, and its stale persisted state is the feedstock for the
         * "loads forever" startup (real-machine forensics, 2026-11-17). The id
         * comes from the real Content tabs (FR-003, 019 lesson ①). A cancelled
         * close never reaches here (FR-005): it returns above with the same
         * instance rebuilt. No loop is possible (FR-007): this only runs on a
         * contentRemoved of a PiAgentPanel content, and a rebuilt Content whose
         * panel failed to construct is an error card — not a PiAgentPanel — so
         * closing it cannot re-enter this branch; a mid-run close still goes
         * through the IDE-native dialog first (019 lesson ②).
         *
         * <p>Deferred one EDT pass (real-machine find): inside the
         * contentRemoved dispatch the platform may not have finished the
         * removal yet, and an emptied tool window is auto-hidden right after —
         * a rebuild queued inside the event lost that race (the fresh content
         * vanished with the hidden window). Running later sees the settled
         * state; if the window already hid, {@code show()} brings it back with
         * its fresh content.
         */
        private void recreateIfLast(Project project) {
            com.intellij.openapi.application.ApplicationManager.getApplication().invokeLater(() -> {
                if (project.isDisposed()) return;
                ToolWindow toolWindow = toolWindowOf(project);
                if (toolWindow == null) return;
                ContentManager manager = toolWindow.getContentManager();
                for (Content content : manager.getContents()) {
                    if (content.getComponent() instanceof PiAgentPanel) return;
                }
                LOG.info("Pi Agent tool window closed to empty; recreating a clean content");
                createInstanceContent(project, toolWindow, nextInstanceId(toolWindow));
                if (!toolWindow.isVisible()) {
                    toolWindow.show();
                }
            });
        }
    }

    private static ToolWindow toolWindowOf(Project project) {
        return ToolWindowManager.getInstance(project).getToolWindow("Pi Agent");
    }

    // -- 12: the close confirmation ------------------------------------------

    /**
     * The dialog answers, mirrored from the platform so the pure decision
     * below does not need the dialog class.
     *
     * {@code com.intellij.openapi.ui.MessageConstants}: YES = 0, NO = 1.
     */
    static final int ANSWER_YES = 0;
    static final int ANSWER_NO = 1;

    /** What a close does, given the user's answer. */
    enum CloseOutcome {
        /** The instance is stopped and the tab goes away with it. */
        STOP_INSTANCE,
        /** The tab is rebuilt with the same instance id; the instance lives on. */
        KEEP_INSTANCE,
    }

    /**
     * 12: closing a pi instance always asks first.
     *
     * The old guard asked only while a run was in flight, so an idle
     * instance closed without a warning and the conversation in it was lost.
     * The question is asked unconditionally; the answer alone decides.
     */
    static boolean asksForCloseConfirmation() {
        return true;
    }

    /**
     * What the user's answer means.
     *
     * "No" keeps the instance — the caller rebuilds a fresh Content with the
     * same id, because the old panel is already disposed by then.
     */
    static CloseOutcome closeOutcome(int answer) {
        return answer == ANSWER_NO ? CloseOutcome.KEEP_INSTANCE : CloseOutcome.STOP_INSTANCE;
    }

    // -- 7: which pi instance the user is looking at -------------------------

    /**
     * The pi instance whose tab was selected last.
     *
     * IDE actions (Explain/Fix/Send with Pi) must land in the instance the
     * user is looking at, not always in instance 1 (issue #7). The tool
     * window's selected content is the primary signal, but it can be a
     * browser tab — so the last selected *pi* instance is remembered here and
     * used as the fallback.
     */
    private static final Key<Integer> LAST_SELECTED_PI_INSTANCE =
            Key.create("pi.agent.lastSelectedPiInstance");

    /**
     * The pi instance that was selected last, or null when no pi tab has
     * been selected yet.
     */
    @Nullable
    public static Integer lastSelectedPiInstanceId(@Nullable Project project) {
        return project == null ? null : project.getUserData(LAST_SELECTED_PI_INSTANCE);
    }

    /**
     * Remembers the selected pi instance.
     *
     * Only pi panels count: a browser tab in the same tool window is not a pi
     * instance and must not overwrite the remembered id.
     */
    private static final class SelectionTracker implements ContentManagerListener {
        private final Project project;

        SelectionTracker(Project project) {
            this.project = project;
        }

        @Override
        public void selectionChanged(@NotNull ContentManagerEvent event) {
            Content selected = event.getContent();
            if (selected == null) return;
            if (selected.getComponent() instanceof PiAgentPanel panel) {
                project.putUserData(LAST_SELECTED_PI_INSTANCE, panel.getId());
            }
        }
    }

    /** 019 D1/D8: smallest unused id taken from the real Content tabs. */
    private static int nextInstanceId(ToolWindow toolWindow) {
        Set<Integer> used = new HashSet<>();
        for (Content content : toolWindow.getContentManager().getContents()) {
            if (content.getComponent() instanceof PiAgentPanel panel) {
                used.add(panel.getId());
            }
        }
        return smallestUnusedId(used);
    }

    /** The id allocator itself, extracted pure for unit testing (046). */
    static int smallestUnusedId(Set<Integer> used) {
        int n = 1;
        while (used.contains(n)) n++;
        return n;
    }

    private JComponent buildContent(Project project, int instanceId) {
        if (!canLoad(JCEF_BROWSER) || !canLoad(JCEF_APP)) {
            LOG.warn("JCEF classes are not available; Pi Agent cannot embed its UI");
            return new PiUiErrorPanel(
                    "Pi Agent needs the IDE's Web Browser component",
                    List.of(
                            "This IDE build does not ship JCEF (the embedded Chromium the panel",
                            "draws with), so the chat UI cannot be shown inside the IDE.",
                            "",
                            "Install a full JetBrains IDE build (or enable the Web Browser",
                            "component) and reopen the tool window."),
                    null,
                    null);
        }
        try {
            return new PiAgentPanel(project, instanceId);
        } catch (Throwable t) {
            // Class-level failures (NoClassDefFoundError, JCEF init) must not
            // escape into the platform: the tool window would stay blank.
            LOG.warn("Pi Agent panel could not be created", t);
            return new PiUiErrorPanel(
                    "Pi Agent panel could not be created",
                    List.of(
                            "The tool window failed to build its content: "
                                    + (t.getMessage() == null ? t.getClass().getName() : t.getMessage()),
                            "",
                            "See Help → Show Log in Explorer for the full stack trace."),
                    null,
                    null);
        }
    }

    private static boolean canLoad(String className) {
        try {
            // initialize=false: a missing class is what we are probing for, and
            // JCEF static initializers must not run during the probe.
            Class.forName(className, false, PiAgentToolWindowFactory.class.getClassLoader());
            return true;
        } catch (ClassNotFoundException | LinkageError e) {
            return false;
        }
    }
}
