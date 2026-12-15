package dev.pi.agent.manage

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The manage panel's session row must not appear on an IDE that cannot host
 * the JetBrains MCP Server (#15/#16).
 *
 * Before automatic registration the row was hidden on such an IDE by accident:
 * the switch defaulted to off and the settings block was hidden. Flipping the
 * default to ON exposed that hole — a 2024.3 IDE would have shown a row for a
 * server it does not have. These cases pin the gate itself.
 */
class PiManageSessionRowGateTest {

    private fun piList(vararg names: String): JsonObject = buildJsonObject {
        put("servers", buildJsonArray {
            names.forEach { add(buildJsonObject { put("name", it) }) }
        })
        put("errors", JsonArray(emptyList()))
    }

    private fun names(raw: JsonObject): List<String> =
        raw["servers"]!!.jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content }

    @Test
    fun `an IDE without the bundled MCP server gets no session row at all`() {
        val raw = piList("filesystem")

        val result = PiManage.withSessionServer(raw, mcpCapable = false)

        // Not "unavailable", not "pending": the row does not exist, exactly as
        // before automatic registration.
        assertEquals(listOf("filesystem"), names(result))
        assertTrue(result["servers"]!!.jsonArray.none {
            it.jsonObject["readonly"]?.jsonPrimitive?.content?.toBooleanStrictOrNull() == true
        })
    }

    @Test
    fun `an unknown capability hides the row too`() {
        // Same fail-closed rule as the settings block: an IDE we cannot
        // identify must not be shown a server it may not have.
        val result = PiManage.withSessionServer(piList("filesystem"), mcpCapable = false)

        assertEquals(1, result["servers"]!!.jsonArray.size)
    }

    @Test
    fun `a capable IDE still gets its session row`() {
        // The gate is the only thing that changed: on an IDE that can host the
        // server the row is projected as before, read-only.
        val result = PiManage.withSessionServer(piList("filesystem"), mcpCapable = true)

        val session = result["servers"]!!.jsonArray
            .map { it.jsonObject }
            .first { it["readonly"]?.jsonPrimitive?.content?.toBooleanStrictOrNull() == true }
        assertEquals(JetBrainsMcpServer.SCOPE_SESSION, session["scope"]!!.jsonPrimitive.content)
    }

    @Test
    fun `a file-based server of the same name is not doubled`() {
        // The session row is the truth for this IDE, so it replaces a stale
        // file-based entry of the same name instead of showing two rows.
        val raw = buildJsonObject {
            put("servers", buildJsonArray {
                add(buildJsonObject { put("name", "jetbrains"); put("scope", JsonPrimitive("global")) })
            })
        }

        val result = PiManage.withSessionServer(raw, mcpCapable = true)

        assertEquals(listOf("jetbrains"), names(result))
    }
}
