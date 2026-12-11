package dev.pi.agent.settings

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The Settings MCP block's field grammar: "KEY=VALUE"/"KEY:VALUE" parsing,
 * and the payload assembly that decides which of command/url is taken. Both
 * are pure functions in [PiAgentSettingsMcpSection]'s companion so a unit
 * test can pin them without constructing a Swing panel.
 */
class PiAgentSettingsMcpSectionTest {

    @Test
    fun `parseLines reads env lines and skips blanks`() {
        val (values, error) = PiAgentSettingsMcpSection.parseLines("A=1\n\nB=two words\n")
        assertNull(error)
        assertEquals(mapOf("A" to "1", "B" to "two words"), values)
    }

    @Test
    fun `parseLines fails the whole parse on the first bad line`() {
        val (_, error) = PiAgentSettingsMcpSection.parseLines("A=1\nbadline\n")
        assertTrue(error!!.contains("badline"))
    }

    @Test
    fun `parseLines supports colon lines for headers`() {
        val (values, error) = PiAgentSettingsMcpSection.parseLines("X-Test: 1\nAuthorization: Bearer x", colon = true)
        assertNull(error)
        assertEquals(mapOf("X-Test" to "1", "Authorization" to "Bearer x"), values)
    }

    @Test
    fun `parseLines keeps a value that itself contains the separator`() {
        val (values, error) = PiAgentSettingsMcpSection.parseLines("URL=http://a?x=1&y=2")
        assertNull(error)
        assertEquals(mapOf("URL" to "http://a?x=1&y=2"), values)
    }

    @Test
    fun `toAddParams assembles the stdio fields`() {
        val params = PiAgentSettingsMcpSection.toAddParams(
            name = "srv",
            command = "npx",
            args = "-y  - foo",
            url = "",
            cwd = "D:/proj",
            description = "does things",
            env = mapOf("A" to "1"),
            headers = mapOf(),
            exposure = "",
        )

        assertEquals("srv", params["name"]!!.jsonPrimitive.content)
        assertEquals("npx", params["command"]!!.jsonPrimitive.content)
        assertEquals(listOf("-y", "-", "foo"), params["args"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("D:/proj", params["cwd"]!!.jsonPrimitive.content)
        assertEquals("does things", params["description"]!!.jsonPrimitive.content)
        assertEquals("1", params["env"]!!.jsonObject["A"]!!.jsonPrimitive.content)
        assertNull(params["headers"])
        assertNull(params["url"])
        // Blank exposure falls back to the plugin's default (deferred).
        assertEquals(dev.pi.agent.manage.PiMcpConfig.DEFAULT_EXPOSURE, params["exposure"]!!.jsonPrimitive.content)
    }

    @Test
    fun `toAddParams assembles the http fields without a command`() {
        val params = PiAgentSettingsMcpSection.toAddParams(
            name = "httpdemo",
            command = "",
            args = "",
            url = "http://127.0.0.1:64342/sse",
            cwd = "",
            description = "",
            env = mapOf(),
            headers = mapOf("X-Test" to "1"),
            exposure = "hidden",
        )

        assertEquals("httpdemo", params["name"]!!.jsonPrimitive.content)
        assertEquals("http://127.0.0.1:64342/sse", params["url"]!!.jsonPrimitive.content)
        assertEquals("1", params["headers"]!!.jsonObject["X-Test"]!!.jsonPrimitive.content)
        assertNull(params["command"])
        assertNull(params["args"])
        assertEquals("hidden", params["exposure"]!!.jsonPrimitive.content)
    }
}