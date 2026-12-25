package dev.pi.agent.toolwindow

import dev.pi.agent.settings.PiAgentSettingsConfigurable
import java.io.InputStream
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue
import org.w3c.dom.Element

class PiStatusActionsTest {

    @Test
    fun `settings target is the Tools Pi Agent configurable`() {
        assertEquals(
            PiAgentSettingsConfigurable::class.java,
            PiStatusActionTargets.settingsConfigurable,
        )
        assertEquals("Pi Agent", PiStatusActionTargets.toolWindowId)
    }

    @Test
    fun `controller dispatches settings and tool window actions through its callbacks`() {
        var settingsCalls = 0
        var toolWindowCalls = 0
        val controller = PiStatusActionController(
            showSettings = { settingsCalls++ },
            activatePiAgent = { toolWindowCalls++ },
        )

        controller.openSettings()
        controller.openPiAgent()

        assertEquals(1, settingsCalls)
        assertEquals(1, toolWindowCalls)
    }

    @Test
    fun `plugin xml registers the tools configurable tool window and status widget`() {
        val doc = loadPluginXml().documentElement

        val configurable = findElement(doc, "applicationConfigurable", "id", "dev.pi.agent.settings")
        assertNotNull(configurable)
        assertEquals("tools", configurable.getAttribute("parentId"))
        assertEquals("Pi Agent", configurable.getAttribute("displayName"))
        assertEquals(
            "dev.pi.agent.settings.PiAgentSettingsConfigurable",
            configurable.getAttribute("instance"),
        )

        val toolWindow = findElement(doc, "toolWindow", "id", "Pi Agent")
        assertNotNull(toolWindow)

        val widget = findElement(doc, "statusBarWidgetFactory", "id", "PiAgentStatusBarWidget")
        assertNotNull(widget)
        assertEquals(
            "dev.pi.agent.toolwindow.PiStatusBarWidgetFactory",
            widget.getAttribute("implementation"),
        )
    }

    private fun findElement(root: Element, tag: String, attr: String, value: String): Element? {
        val nodes = root.getElementsByTagName(tag)
        for (index in 0 until nodes.length) {
            val element = nodes.item(index) as? Element ?: continue
            if (element.getAttribute(attr) == value) return element
        }
        return null
    }

    private fun loadPluginXml(): org.w3c.dom.Document {
        val stream: InputStream = javaClass.classLoader.getResourceAsStream("META-INF/plugin.xml")
            ?: throw AssertionError("META-INF/plugin.xml not found on the classpath")
        return stream.use { input ->
            val factory = DocumentBuilderFactory.newInstance()
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            factory.newDocumentBuilder().parse(input)
        }
    }
}
