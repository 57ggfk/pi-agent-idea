package dev.pi.agent.manage

import com.intellij.openapi.application.PathManager
import com.intellij.openapi.diagnostic.Logger
import dev.pi.agent.process.OsProcess
import dev.pi.agent.process.PiLocator
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.io.OutputStreamWriter
import java.util.concurrent.TimeUnit

/**
 * One-shot MCP connection test (spec 20261209-110300 US4).
 *
 * The chain mirrors [PiLoginSupport]: UI ↔ bridge ↔ [PiMcpProbe] ↔ JSON-lines ↔
 * pi-mcp-probe.mjs ↔ (pi's own @earendil-works/pi-mcp) ↔ the server. The MCP
 * client is never bundled — pi's install is the runtime, so probe and pi speak
 * the same protocol version. The helper takes ONE configuration line on stdin
 * and prints ONE result object on stdout, then exits.
 *
 * Failure classification lives in the helper (it sees the real pi-mcp error
 * types); this side only relays `errorKind` so the UI picks a message.
 * Values of env/headers are never echoed back — the helper redacts them.
 */
object PiMcpProbe {
    private val LOG = Logger.getInstance(PiMcpProbe::class.java)

    // No leading slash: PluginClassLoader resolves root-relative paths.
    private const val SCRIPT_RESOURCE = "pi-mcp-probe/pi-mcp-probe.mjs"
    private const val SCRIPT_FILE_NAME = "pi-mcp-probe.mjs"
    // 058 rework: the probe now uses the built-in lite MCP client instead of
    // pi's bundled SDK, so package-root resolution is no longer needed. Extract
    // the lite client next to the script so its relative import resolves.
    private const val LITE_RESOURCE = "pi-mcp-probe/mcp-client-lite.mjs"

    /** The extracted helper script, overwritten on every run so upgrades propagate. */
    fun scriptFile(): File = File(PathManager.getConfigDir().toFile(), "pi-agent/pi-mcp-probe.mjs")

    internal fun extractScript(): File? {
        val out = scriptFile()
        return try {
            out.parentFile?.mkdirs()
            val resource = PiMcpProbe::class.java.classLoader.getResourceAsStream(SCRIPT_RESOURCE)
            if (resource == null) {
                LOG.warn("pi-mcp-probe resource missing: $SCRIPT_RESOURCE")
                return null
            }
            resource.use { input -> out.outputStream().use { input.copyTo(it) } }
            // 058 rework: extract the lite MCP client beside the script. The
            // probe imports "./mcp-client-lite.mjs" relative to its own dir.
            runCatching {
                val liteOut = File(out.parentFile, "mcp-client-lite.mjs")
                val lite = PiMcpProbe::class.java.classLoader.getResourceAsStream(LITE_RESOURCE)
                lite?.use { input -> liteOut.outputStream().use { input.copyTo(it) } }
            }
            out
        } catch (e: Exception) {
            LOG.warn("failed to install pi-mcp-probe helper", e)
            null
        }
    }

    /**
     * Runs the probe for one server configuration. [params] carries the raw
     * form values (command/args/env/cwd for stdio, url/headers for HTTP) plus
     * an optional `timeoutMs`. The configuration is NOT written to mcp.json —
     * this tests exactly what the user typed.
     */
    private val probeLimiter = NonBlockingLimiter(MAX_CONCURRENT_PROBES)

    fun probe(params: JsonObject): JsonObject = probeLimiter.runOrReject(
        onBusy = {
            buildJsonObject {
                put("ok", false)
                put("state", "error")
                put("errorKind", "busy")
                put("error", "too many connection tests are running at once — try again in a moment")
            }
        },
        block = { runProbeInternal(params) },
    )

    private fun runProbeInternal(params: JsonObject): JsonObject {
        val pi = PiLocator.locate()?.path
            ?: return error("pi CLI not found — set it up in Manage → Environment")
        val node = PiLocator.nodeInterpreterFor(pi)
            ?: return error("node interpreter not found for pi at $pi")
        val script = extractScript()
            ?: return error("cannot extract the connection-test helper (see idea.log)")

        val timeoutMs = (params["timeoutMs"] as? JsonPrimitive)?.content?.toLongOrNull() ?: 15_000L
        val hasConfig = params["command"] != null || params["url"] != null
        val payload = if (hasConfig) buildJsonObject {
            for (key in listOf("command", "args", "env", "cwd", "url", "headers")) {
                params[key]?.let { put(key, it) }
            }
            put("timeoutMs", timeoutMs)
        } else {
            // A saved entry carries name+scope only: the config must be read
            // from mcp.json, never guessed at from the list output (which does
            // not carry command/url).
            val name = (params["name"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
                ?: return error("a server name is required to test a saved entry")
            val scope = (params["scope"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
                ?: PiMcpConfig.SCOPE_GLOBAL
            if (scope == JetBrainsMcpServer.SCOPE_SESSION) {
                return error("this IDE's MCP server endpoint port is not known — no URL to probe")
            }
            val projectPath = (params["projectPath"] as? JsonPrimitive)?.content
            val entry = PiMcpConfig.entryConfig(name, scope, projectPath)
                ?: return error("no MCP server named \"$name\" in scope \"$scope\"")
            buildJsonObject {
                entry.forEach { (k, v) -> if (v is JsonPrimitive || v is JsonArray || v is JsonObject) put(k, v) }
                put("timeoutMs", timeoutMs)
            }
        }

        val command = OsProcess.launchCommand(listOf(node, script.absolutePath, pi))
        val pb = ProcessBuilder(command)
        PiLocator.nodeBinDirFor(pi)?.let { bin ->
            pb.environment()["PATH"] = bin + File.pathSeparator + (pb.environment()["PATH"] ?: "")
        }
        pb.redirectErrorStream(false)
        // Bounded: the helper enforces its own connect timeout, but a stuck
        // spawn must not pin a thread forever. Ceiling = connect timeout + slack.
        val ceilingSeconds = TimeUnit.MILLISECONDS.toSeconds(timeoutMs) + 20
        val result = PiCliRunner.runProcess(pb, ceilingSeconds, payload.toString())
        return parse(result.stdout, result.stderr, result.exitCode)
    }

    /**
     * Parses the helper's single stdout line. Anything unparsable is a
     * `format` failure carrying the raw tail — a helper crash must not be
     * swallowed into a silent "no result".
     */
    internal fun parse(stdout: String, stderr: String, exitCode: Int): JsonObject {
        val line = stdout.trim().lineSequence().lastOrNull { it.isNotBlank() }
        if (line != null) {
            val obj = runCatching { Json.parseToJsonElement(line).jsonObject }.getOrNull()
            if (obj != null) return obj
        }
        // A real result always carries a state field; reaching here means the
        // helper died before answering.
        val tail = (stderr.ifBlank { stdout }).trim().take(300)
        return buildJsonObject {
            put("ok", false)
            put("state", "error")
            put("errorKind", "format")
            put("error", "connection test produced no result" + if (tail.isBlank()) "" else ": $tail")
        }
    }

    /**
     * The tool catalog for one saved server (spec 20261209-110300 US5): the same
     * probe channel as [probe], addressed by name+scope, with the entry's own
     * exposure riding along so the UI can show the deferred hint.
     */
    fun mcpTools(params: JsonObject): JsonObject {
        // A direct url means the entry lives in no config file: the plugin's
        // own session-level MCP server is registered at runtime, so the only
        // way to list its tools is to connect to the endpoint directly
        // (FR-017). Nothing is written; this is a read-only probe.
        val directUrl = (params["url"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
        if (directUrl != null) {
            val exposure = (params["exposure"] as? JsonPrimitive)?.content
            val result = probe(buildJsonObject {
                put("url", directUrl)
                put("timeoutMs", 15_000L)
            })
            return toolsResult(result, exposure)
        }
        val name = (params["name"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
            ?: return error("a server name is required")
        val scope = (params["scope"] as? JsonPrimitive)?.content?.takeIf { it.isNotBlank() }
            ?: PiMcpConfig.SCOPE_GLOBAL
        val projectPath = (params["projectPath"] as? JsonPrimitive)?.content
        val entry = PiMcpConfig.entryConfig(name, scope, projectPath)
            ?: return error("no MCP server named \"$name\" in scope \"$scope\"")
        val result = probe(buildJsonObject {
            entry.forEach { (k, v) -> if (v is JsonPrimitive || v is JsonArray || v is JsonObject) put(k, v) }
            put("timeoutMs", 15_000L)
        })
        val exposure = entry["exposure"]?.let { it as? JsonPrimitive }?.content
        return toolsResult(result, exposure)
    }

    /** Relays a probe answer as a tool catalog (the shape the panel renders). */
    private fun toolsResult(result: JsonObject, exposure: String?): JsonObject =
        buildJsonObject {
            // Only relay the keys the probe actually answered with: a
            // JsonElement? would silently widen put() to the Any overload.
            result["ok"]?.let { put("ok", it) }
            result["state"]?.let { put("state", it) }
            result["errorKind"]?.let { put("errorKind", it) }
            result["error"]?.let { put("error", it) }
            result["durationMs"]?.let { put("durationMs", it) }
            put("exposure", exposure ?: "")
            put("tools", result["tools"] ?: buildJsonArray { })
        }

    private fun error(message: String): JsonObject = buildJsonObject {
        put("ok", false)
        put("state", "error")
        put("errorKind", "unknown")
        put("error", message)
    }
    private const val MAX_CONCURRENT_PROBES = 2
}
