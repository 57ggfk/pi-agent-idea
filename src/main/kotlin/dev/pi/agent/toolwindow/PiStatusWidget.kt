package dev.pi.agent.toolwindow

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.popup.JBPopup
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.ui.popup.JBPopupListener
import com.intellij.openapi.ui.popup.LightweightWindowEvent
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.wm.StatusBar
import com.intellij.openapi.wm.StatusBarWidget
import com.intellij.openapi.wm.StatusBarWidgetFactory
import com.intellij.openapi.wm.ToolWindow
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.openapi.wm.WindowManager
import com.intellij.openapi.wm.ex.ToolWindowManagerListener
import com.intellij.ui.content.ContentManager
import com.intellij.ui.content.ContentManagerEvent
import com.intellij.ui.content.ContentManagerListener
import com.intellij.ui.popup.PopupState
import com.intellij.util.Consumer
import com.intellij.util.messages.MessageBusConnection
import dev.pi.agent.PiAgentBundle
import dev.pi.agent.process.PiApprovalSupport
import dev.pi.agent.process.PiConnectionState
import dev.pi.agent.process.PiDiskVersion
import dev.pi.agent.process.PiDiskVersionWatcher
import dev.pi.agent.process.PiProcessManager
import dev.pi.agent.process.PiUserPrefs
import java.awt.Component
import java.awt.Dimension
import java.awt.GraphicsEnvironment
import java.awt.Point
import java.awt.event.MouseEvent
import java.util.concurrent.atomic.AtomicBoolean
import javax.swing.JComponent
import javax.swing.SwingUtilities
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull

/** Shows the pi process state; clicking opens the read-only status popup. */
class PiStatusBarWidgetFactory : StatusBarWidgetFactory {

    override fun getId(): String = ID

    override fun getDisplayName(): String = "Pi Agent"

    override fun createWidget(project: Project): StatusBarWidget = PiStatusWidget(project)

    override fun disposeWidget(widget: StatusBarWidget) {
        Disposer.dispose(widget)
    }

    override fun canBeEnabledOn(statusBar: StatusBar): Boolean = true

    companion object {
        const val ID = "PiAgentStatusBarWidget"
    }
}

class PiStatusWidget(private val project: Project) :
    StatusBarWidget, StatusBarWidget.TextPresentation {

    private val manager = PiProcessManager.getInstance(project)
    private val sync = PiStatusSync.getInstance(project)
    private val diskWatcher = project.getService(PiDiskVersionWatcher::class.java)

    @Volatile
    private var disposed = false

    @Volatile
    private var lastSnapshot: PiStatusSnapshot? = null

    @Volatile
    private var lastDiskVersion: String? = null

    @Volatile
    private var attachedContentManager: ContentManager? = null

    /**
     * `ToolWindowImpl.getContentManager()` touches the content manager, which the platform only
     * allows on the EDT. Status-bar widgets can be constructed / read from pooled threads
     * (e.g. `IdeStatusBarImpl.init` runs on a background dispatcher), so live reads are taken
     * on the EDT and off-EDT callers fall back to this cache.
     */
    @Volatile
    private var cachedContentIds: List<Int> = emptyList()

    @Volatile
    private var cachedSelectedId: Int? = null

    private var messageBusConnection: MessageBusConnection? = null
    private val refreshScheduled = AtomicBoolean(false)
    private var refreshingOnEdt = false

    private val popupState: PopupState<JBPopup> = PopupState.forPopup()
    private var activePopup: JBPopup? = null
    private var activePopupPanel: PiStatusPopupPanel? = null
    private var activeAnchorOwner: JComponent? = null
    private var activeAnchorBounds: PiIntRect? = null
    private var activePopupView: PiStatusPopupView? = null

    private val projectStateListener: (Int, PiConnectionState) -> Unit = { _, _ ->
        requestRefresh()
    }

    private val instanceSetListener: () -> Unit = { requestRefresh() }

    private val syncListener: () -> Unit = { requestRefresh() }

    private val diskListener: (String?) -> Unit = { version ->
        lastDiskVersion = version
        requestRefresh()
    }

    private val contentListener = object : ContentManagerListener {
        override fun selectionChanged(event: ContentManagerEvent) {
            refreshContentCache()
            requestRefresh()
        }

        override fun contentAdded(event: ContentManagerEvent) {
            refreshContentCache()
            requestRefresh()
        }

        override fun contentRemoved(event: ContentManagerEvent) {
            refreshContentCache()
            requestRefresh()
        }
    }

    private val toolWindowListener = object : ToolWindowManagerListener {
        override fun toolWindowRegistered(toolWindowId: String) {
            if (toolWindowId == TOOL_WINDOW_ID) {
                attachContentManager()
                requestRefresh()
            }
        }

        override fun toolWindowUnregistered(toolWindowId: String, toolWindow: ToolWindow) {
            if (toolWindowId == TOOL_WINDOW_ID) {
                detachContentManager()
                cachedContentIds = emptyList()
                cachedSelectedId = null
                requestRefresh()
            }
        }
    }

    init {
        // `attachContentManager()` must run on the EDT: `createWidget` can be invoked from a
        // background dispatcher, and tool-window content is EDT-only.
        attachContentManager()
        messageBusConnection = project.messageBus.connect().also { connection ->
            connection.subscribe(ToolWindowManagerListener.TOPIC, toolWindowListener)
        }
        manager.addProjectStateListener(projectStateListener)
        manager.addInstanceSetListener(instanceSetListener)
        sync.addListener(syncListener)
        diskWatcher.addListener(diskListener)
        if (SwingUtilities.isEventDispatchThread()) {
            ApplicationManager.getApplication().executeOnPooledThread {
                if (!disposed) runCatching { diskWatcher.start() }
            }
        } else {
            runCatching { diskWatcher.start() }
        }
        if (SwingUtilities.isEventDispatchThread()) {
            refreshOnEdt()
        } else {
            requestRefresh()
        }
    }

    override fun ID(): String = PiStatusBarWidgetFactory.ID

    override fun getPresentation(): StatusBarWidget.WidgetPresentation = this

    override fun getText(): String = textOf(snapshot())

    override fun getTooltipText(): String = tooltipOf(snapshot())

    override fun getAlignment(): Float = 0.5f

    override fun getClickConsumer(): Consumer<MouseEvent>? = Consumer { event ->
        if (disposed) return@Consumer
        if (popupState.isRecentlyHidden) return@Consumer
        if (popupState.isShowing) {
            popupState.hidePopup()
            return@Consumer
        }
        showPopup(event)
    }

    override fun dispose() {
        if (disposed) return
        disposed = true
        val popup = activePopup
        clearActivePopup()
        if (popup != null && !popup.isDisposed) {
            runCatching { popup.cancel() }
        }
        detachContentManager()
        runCatching { messageBusConnection?.disconnect() }
        messageBusConnection = null
        manager.removeProjectStateListener(projectStateListener)
        manager.removeInstanceSetListener(instanceSetListener)
        sync.removeListener(syncListener)
        diskWatcher.removeListener(diskListener)
    }

    private fun snapshot(): PiStatusSnapshot =
        lastSnapshot ?: buildSnapshot().also { lastSnapshot = it }

    private fun buildSnapshot(): PiStatusSnapshot {
        // Live tool-window reads are EDT-only; off-EDT callers (`getText` / `getTooltipText`
        // invoked by the status bar) use the cache refreshed on the EDT.
        if (SwingUtilities.isEventDispatchThread()) refreshContentCache()
        val contentIds = cachedContentIds
        val managerIds = manager.liveInstanceIds()
        val liveIds = if (contentIds.isNotEmpty()) contentIds.toSet() else managerIds.toSet()
        val total = if (contentIds.isNotEmpty()) contentIds.size else managerIds.size.coerceAtLeast(1)
        val selected = cachedSelectedId
        val lastSelected = PiAgentToolWindowFactory.lastSelectedPiInstanceId(project)
        val activeId = selected
            ?: lastSelected?.takeIf { it in liveIds }
            ?: contentIds.firstOrNull()
            ?: managerIds.firstOrNull()
            ?: 1
        val state = manager.stateOf(activeId)
        val web = sync.snapshot(activeId)
        val persistedAutoRetry = runCatching {
            PiUserPrefs.getInstance(project).autoRetry()
        }.getOrNull()
        val policyApproval = runCatching {
            val mode = (PiApprovalSupport.policy()["mode"] as? JsonPrimitive)?.contentOrNull
            PiApprovalStatus.fromWire(mode)
        }.getOrNull()
        return PiStatusResolver.resolve(
            state = state,
            instanceId = activeId,
            totalInstances = total,
            web = web,
            persistedAutoRetry = persistedAutoRetry,
            policyApproval = policyApproval,
            diskVersion = lastDiskVersion,
        )
    }

    private fun toolWindow(): ToolWindow? =
        ToolWindowManager.getInstance(project).getToolWindow(TOOL_WINDOW_ID)

    private fun selectedPiInstanceId(): Int? {
        val content = toolWindow()?.contentManager?.selectedContent ?: return null
        return (content.component as? PiAgentPanel)?.id
    }

    private fun toolWindowPiInstanceIds(): List<Int> = toolWindow()
        ?.contentManager
        ?.contents
        ?.mapNotNull { (it.component as? PiAgentPanel)?.id }
        ?.sorted()
        .orEmpty()

    private fun instanceSummary(snapshot: PiStatusSnapshot): String =
        if (snapshot.instanceTotal > 1) {
            "Pi ${snapshot.instance} / ${snapshot.instanceTotal}"
        } else {
            "Pi ${snapshot.instance}"
        }

    private fun textOf(snapshot: PiStatusSnapshot): String {
        val summary = instanceSummary(snapshot)
        return when (snapshot.runState) {
            PiRunState.RUNNING -> "$summary ${snapshot.version ?: ""}".trim()
            PiRunState.STARTING -> "$summary …"
            PiRunState.EXITED -> "$summary ⚠"
            PiRunState.NOT_STARTED -> summary
        }
    }

    private fun tooltipOf(snapshot: PiStatusSnapshot): String {
        val summary = instanceSummary(snapshot)
        return when (snapshot.runState) {
            PiRunState.RUNNING ->
                "$summary: " + PiAgentBundle.message("status.running") +
                    (snapshot.version?.let { " ($it)" } ?: "") + diskVersionNote(snapshot.version)
            PiRunState.STARTING ->
                "$summary: " + PiAgentBundle.message("status.starting")
            PiRunState.EXITED ->
                "$summary: " + PiAgentBundle.message("status.exited", snapshot.exitMessage ?: "")
            PiRunState.NOT_STARTED ->
                "$summary: " + PiAgentBundle.message("status.notStarted")
        }
    }

    /**
     * A note about the on-disk installation when it differs from the running
     * one — the user upgraded pi outside the IDE and the running process
     * still has the old code (issue #6). Silent otherwise.
     */
    private fun diskVersionNote(running: String?): String {
        val disk = lastDiskVersion ?: runCatching { PiDiskVersion.current() }.getOrNull() ?: return ""
        if (running == null || disk == running) return ""
        return " — " + PiAgentBundle.message("status.diskVersion", disk)
    }

    private fun requestRefresh() {
        if (disposed) return
        if (SwingUtilities.isEventDispatchThread()) {
            refreshOnEdt()
            return
        }
        if (refreshScheduled.compareAndSet(false, true)) {
            ApplicationManager.getApplication().invokeLater {
                refreshScheduled.set(false)
                if (!disposed) refreshOnEdt()
            }
        }
    }

    private fun refreshOnEdt() {
        if (disposed || refreshingOnEdt) return
        refreshingOnEdt = true
        try {
            val snapshot = buildSnapshot()
            lastSnapshot = snapshot
            runCatching {
                WindowManager.getInstance().getStatusBar(project)?.updateWidget(ID())
            }
            val popup = activePopup
            val panel = activePopupPanel
            val owner = activeAnchorOwner
            val anchor = activeAnchorBounds
            if (popup != null && panel != null && owner != null && anchor != null && !popup.isDisposed) {
                val view = PiStatusPopupPresenter.present(
                    snapshot,
                    ideSettings = PiIdeSettingsSnapshot.readOrNull(),
                )
                if (view != activePopupView) {
                    activePopupView = view
                    panel.updateView(view)
                }
                if (popup.isVisible) {
                    runCatching { applyPlacement(popup, panel, owner, anchor) }
                }
            }
        } finally {
            refreshingOnEdt = false
        }
    }

    private fun showPopup(event: MouseEvent) {
        val anchor = popupAnchorFor(event) ?: return
        val snapshot = snapshot()
        val actions = PiStatusActions.forProject(project)
        val initialView = PiStatusPopupPresenter.present(
            snapshot,
            ideSettings = PiIdeSettingsSnapshot.readOrNull(),
        )
        val panel = PiStatusPopupPanel(
            onOpenSettings = {
                closePopupThen { actions.openSettings() }
            },
            onOpenPiAgent = {
                closePopupThen { actions.openPiAgent() }
            },
            initialView = initialView,
        )
        val listener = object : JBPopupListener {
            override fun beforeShown(event: LightweightWindowEvent) {
                val popup = event.asPopup()
                val activePanel = activePopupPanel
                val owner = activeAnchorOwner
                val bounds = activeAnchorBounds
                if (activePopup === popup && activePanel != null && owner != null && bounds != null) {
                    runCatching { applyPlacement(popup, activePanel, owner, bounds) }
                }
            }

            override fun onClosed(event: LightweightWindowEvent) {
                if (activePopup === event.asPopup()) clearActivePopup()
            }
        }
        val popup = JBPopupFactory.getInstance()
            .createComponentPopupBuilder(panel, null)
            .setProject(project)
            .setModalContext(false)
            .setCancelOnClickOutside(PiStatusPopupBehavior.cancelOnClickOutside)
            .setCancelKeyEnabled(PiStatusPopupBehavior.cancelKeyEnabled)
            .setCancelOnOtherWindowOpen(PiStatusPopupBehavior.cancelOnOtherWindowOpen)
            .setFocusable(PiStatusPopupBehavior.focusable)
            .setRequestFocus(PiStatusPopupBehavior.requestFocus)
            .setLocateWithinScreenBounds(PiStatusPopupBehavior.locateWithinScreenBounds)
            .setResizable(PiStatusPopupBehavior.resizable)
            .setMovable(PiStatusPopupBehavior.movable)
            .setShowBorder(PiStatusPopupBehavior.showBorder)
            .addListener(listener)
            .createPopup()
        activePopup = popup
        activePopupPanel = panel
        activeAnchorOwner = anchor.owner
        activeAnchorBounds = anchor.bounds
        activePopupView = initialView
        popupState.prepareToShow(popup)
        try {
            popup.show(anchor.owner)
            if (!popup.isDisposed) {
                runCatching { applyPlacement(popup, panel, anchor.owner, anchor.bounds) }
            }
        } catch (_: Exception) {
            clearActivePopup()
            if (!popup.isDisposed) runCatching { popup.cancel() }
        }
    }

    private fun closePopupThen(action: () -> Unit) {
        val popup = activePopup
        clearActivePopup()
        if (popup != null && !popup.isDisposed) {
            runCatching { popup.cancel() }
        }
        action()
    }

    private fun clearActivePopup() {
        activePopup = null
        activePopupPanel = null
        activeAnchorOwner = null
        activeAnchorBounds = null
        activePopupView = null
    }

    private fun popupAnchorFor(event: MouseEvent): PopupAnchor? {
        usableAnchor(event.component as? JComponent)?.let { clicked ->
            screenRect(clicked)?.let { return PopupAnchor(clicked, it) }
        }
        usableAnchor(WindowManager.getInstance().getStatusBar(project)?.component)?.let { bar ->
            screenRect(bar)?.let { return PopupAnchor(bar, it) }
        }
        val ide = usableAnchor(WindowManager.getInstance().getIdeFrame(project)?.component)
        if (ide != null) {
            screenRect(ide)?.let { rect ->
                return PopupAnchor(ide, PiIntRect(rect.right - 1, rect.bottom - 1, 1, 1))
            }
        }
        return null
    }

    private fun usableAnchor(component: JComponent?): JComponent? = component?.takeIf {
        it.isShowing && it.width > 0 && it.height > 0
    }

    private fun screenRect(component: Component): PiIntRect? {
        if (component.width <= 0 || component.height <= 0) return null
        val location = runCatching { component.locationOnScreen }.getOrNull() ?: return null
        return PiIntRect(location.x, location.y, component.width, component.height)
    }

    private fun screenBounds(anchorOwner: JComponent): PiIntRect {
        val configuration = anchorOwner.graphicsConfiguration
        if (configuration != null) {
            val bounds = configuration.bounds
            return PiIntRect(bounds.x, bounds.y, bounds.width, bounds.height)
        }
        val bounds = GraphicsEnvironment.getLocalGraphicsEnvironment().maximumWindowBounds
        return PiIntRect(bounds.x, bounds.y, bounds.width, bounds.height)
    }

    private fun ideBounds(anchorOwner: JComponent, screen: PiIntRect): PiIntRect {
        val ideRect = WindowManager.getInstance().getIdeFrame(project)?.component?.let(::screenRect)
        if (ideRect != null) return ideRect
        val window = SwingUtilities.getWindowAncestor(anchorOwner)
        return window?.let(::screenRect) ?: screen
    }

    private fun applyPlacement(
        popup: JBPopup,
        panel: PiStatusPopupPanel,
        anchorOwner: JComponent,
        anchorBounds: PiIntRect,
    ) {
        val preferredSize = panel.preferredSize
        val insets = popup.content.insets
        val preferred = PiIntRect(
            x = 0,
            y = 0,
            width = preferredSize.width + insets.left + insets.right,
            height = preferredSize.height + insets.top + insets.bottom,
        )
        val screen = screenBounds(anchorOwner)
        val ide = ideBounds(anchorOwner, screen)
        val placed = PiPopupPlacement.place(anchorBounds, preferred, ide, screen)
        popup.setSize(Dimension(placed.width, placed.height))
        popup.setLocation(Point(placed.x, placed.y))
    }

    private fun attachContentManager() {
        if (disposed) return
        if (!SwingUtilities.isEventDispatchThread()) {
            ApplicationManager.getApplication().invokeLater { attachContentManager() }
            return
        }
        val contentManager = toolWindow()?.contentManager ?: return
        if (attachedContentManager === contentManager) return
        detachContentManager()
        contentManager.addContentManagerListener(contentListener)
        attachedContentManager = contentManager
        refreshContentCache()
    }

    private fun detachContentManager() {
        val contentManager = attachedContentManager
        attachedContentManager = null
        if (contentManager != null) {
            runCatching { contentManager.removeContentManagerListener(contentListener) }
        }
    }

    /** Refreshes [cachedContentIds] / [cachedSelectedId]; call on the EDT only. */
    private fun refreshContentCache() {
        cachedContentIds = toolWindowPiInstanceIds()
        cachedSelectedId = selectedPiInstanceId()
    }

    private data class PopupAnchor(
        val owner: JComponent,
        val bounds: PiIntRect,
    )

    companion object {
        private const val TOOL_WINDOW_ID = "Pi Agent"
    }
}
