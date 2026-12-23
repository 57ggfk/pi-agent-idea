package dev.pi.agent.settings

import java.io.File
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The IDE-side bundle strings, checked against the behaviour they claim.
 *
 * These are plain text, so nothing else guards them: a wording that says
 * "direct" where the code writes "deferred" ships as a lie in the UI and
 * no compile step notices. The checks below read the bundle files as they
 * are shipped, so a stale sentence fails the build.
 */
class PiAgentBundleTextTest {

    private fun bundle(name: String): String {
        val file = File("src/main/resources/messages/$name")
        assertTrue(file.isFile, "missing bundle: ${file.absolutePath}")
        return file.readText()
    }

    private fun value(bundle: String, key: String): String {
        val line = bundle.lines().firstOrNull { it.startsWith("$key=") }
            ?: error("bundle has no key $key")
        return line.substringAfter("$key=")
    }

    @Test
    fun `the added-server message does not claim direct exposure`() {
        // The plugin writes deferred for a new server; the message must not
        // tell the user otherwise.
        val en = bundle("PiAgentBundle.properties")
        val zh = bundle("PiAgentBundle_zh_CN.properties")

        assertFalse(
            value(en, "settings.mcp.added").contains("exposed as direct"),
            "the English message still claims direct exposure",
        )
        assertFalse(
            value(zh, "settings.mcp.added").contains("以 direct 暴露"),
            "the Chinese message still claims direct exposure",
        )
        // And it must say what actually happens.
        assertTrue(
            value(en, "settings.mcp.added").contains("deferred"),
            "the English message does not mention the deferred default",
        )
        assertTrue(
            value(zh, "settings.mcp.added").contains("deferred"),
            "the Chinese message does not mention the deferred default",
        )
    }

    @Test
    fun `the generic form's exposure hint names the default in both languages`() {
        val en = bundle("PiAgentBundle.properties")
        val zh = bundle("PiAgentBundle_zh_CN.properties")

        assertTrue(
            value(en, "settings.mcp.exposureHint").contains("Default is deferred"),
            "the English exposure hint does not say what the default is",
        )
        assertTrue(
            value(zh, "settings.mcp.exposureHint").contains("默认 deferred"),
            "the Chinese exposure hint does not say what the default is",
        )
    }

    @Test
    fun `the port source is named in both languages`() {
        // The UI has to say where the port came from: the IDE's settings
        // file, a running IDE, or the user.
        val en = bundle("PiAgentBundle.properties")
        val zh = bundle("PiAgentBundle_zh_CN.properties")

        for (key in listOf(
            "settings.jetbrainsMcp.portFromConfig",
            "settings.jetbrainsMcp.portFromRunning",
            "settings.jetbrainsMcp.portFromManual",
        )) {
            assertTrue(value(en, key).isNotBlank(), "English $key is empty")
            assertTrue(value(zh, key).isNotBlank(), "Chinese $key is empty")
        }
    }

    @Test
    fun `the direct warning quotes the measured token cost`() {
        val en = bundle("PiAgentBundle.properties")
        val zh = bundle("PiAgentBundle_zh_CN.properties")

        // {0} is the token estimate, {1} the tool count; both are filled
        // from the measured constants at runtime.
        assertTrue(value(en, "settings.jetbrainsMcp.exposure.directWarning").contains("{0}"))
        assertTrue(value(zh, "settings.jetbrainsMcp.exposure.directWarning").contains("{0}"))
    }
}