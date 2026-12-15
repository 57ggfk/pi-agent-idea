package dev.pi.agent.process

import dev.pi.agent.manage.JetBrainsMcpServer
import java.io.File
import java.nio.file.Files
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The automatic registration's wiring — the path the user actually asked for:
 * "IDE 启动即自动注册".
 *
 * Two halves, each pinned on its own:
 *
 *  - [syncJetbrainsMcpSession]: one pass, as a function of plain inputs — the
 *    capability gate, the product code, the master switch and the endpoint
 *    decide whether this IDE's session config is written;
 *  - [AutoRegisterLoop]: "sync now, then keep syncing" — the first pass runs
 *    inside start(), before any delay, and every tick re-arms exactly one
 *    timer.
 */
class PiJetbrainsMcpAutoRegisterTest {

    private val tempDirs = mutableListOf<File>()

    private fun tempDir(): File =
        Files.createTempDirectory("pi-jb-mcp-wire").toFile().also { tempDirs += it }

    @AfterTest
    fun cleanup() {
        tempDirs.forEach { runCatching { it.deleteRecursively() } }
    }

    private fun writeInstance(dir: File, pid: Int, mcpUrl: String?) {
        dir.mkdirs()
        val props = if (mcpUrl != null) """{"mcpServerUrl":"$mcpUrl"}""" else "{}"
        File(dir, "$pid-ide-instance.json").writeText("""{"pid":$pid,"properties":$props}""")
    }

    private fun sync(
        capable: Boolean = true,
        productCode: String? = "IU",
        enabled: Boolean = true,
        configDir: File,
        discoveryDir: File,
        temp: File,
        pid: Long = 4242L,
    ): Boolean = syncJetbrainsMcpSession(
        capable = capable,
        productCode = productCode,
        enabled = enabled,
        serverName = "jetbrains",
        exposure = "deferred",
        configDir = configDir,
        discoveryDir = discoveryDir,
        pid = pid,
        tempDir = temp,
    )

    // -- one pass: the gates -------------------------------------------------

    @Test
    fun `the first pass registers as soon as this IDE has an endpoint`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val temp = tempDir()

        assertTrue(sync(configDir = tempDir(), discoveryDir = discovery, temp = temp))

        val config = JetBrainsMcpServer.sessionConfigFile("IU", 4242, temp)
        assertTrue(config.isFile)
        assertEquals(
            "http://127.0.0.1:64342/stream",
            JetBrainsMcpServer.readSessionConfig(config)!!.url,
        )
    }

    @Test
    fun `an IDE that cannot host the MCP server writes nothing`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val temp = tempDir()

        assertFalse(sync(capable = false, configDir = tempDir(), discoveryDir = discovery, temp = temp))

        assertFalse(JetBrainsMcpServer.sessionConfigFile("IU", 4242, temp).isFile)
    }

    @Test
    fun `an IDE that cannot tell its product code writes nothing`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val temp = tempDir()

        assertFalse(sync(productCode = null, configDir = tempDir(), discoveryDir = discovery, temp = temp))
        assertFalse(sync(productCode = "  ", configDir = tempDir(), discoveryDir = discovery, temp = temp))

        assertEquals(0, temp.listFiles()?.size ?: 0)
    }

    @Test
    fun `with the master switch off the pass removes this process's pair`() {
        val discovery = tempDir()
        writeInstance(discovery, 4242, "http://127.0.0.1:64342/stream")
        val temp = tempDir()
        assertTrue(sync(configDir = tempDir(), discoveryDir = discovery, temp = temp))
        val config = JetBrainsMcpServer.sessionConfigFile("IU", 4242, temp)
        val marker = JetBrainsMcpServer.sessionMarkerFile("IU", 4242, temp)
        marker.writeText("""{"ok":true,"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred","message":""}""")

        assertFalse(sync(enabled = false, configDir = tempDir(), discoveryDir = discovery, temp = temp))

        assertFalse(config.isFile)
        assertFalse(marker.isFile)
    }

    @Test
    fun `a pass with no endpoint yet writes nothing and keeps a live registration`() {
        val temp = tempDir()
        val config = JetBrainsMcpServer.sessionConfigFile("IU", 4242, temp)
        config.writeText("""{"serverName":"jetbrains","url":"http://127.0.0.1:64342/stream","exposure":"deferred"}""")

        // No discovery record carries a port yet.
        assertFalse(sync(configDir = tempDir(), discoveryDir = tempDir(), temp = temp))

        // The running session keeps what it registered: an off IDE marks the
        // row unavailable, it does not unregister (#5/#6).
        assertTrue(config.isFile)
    }

    @Test
    fun `a later pass picks up a port that appeared after the first one`() {
        val discovery = tempDir()
        val temp = tempDir()

        assertFalse(sync(configDir = tempDir(), discoveryDir = discovery, temp = temp))

        writeInstance(discovery, 4242, "http://127.0.0.1:64542/stream")
        assertTrue(sync(configDir = tempDir(), discoveryDir = discovery, temp = temp))

        assertEquals(
            "http://127.0.0.1:64542/stream",
            JetBrainsMcpServer.readSessionConfig(
                JetBrainsMcpServer.sessionConfigFile("IU", 4242, temp),
            )!!.url,
        )
    }

    // -- the timing policy ---------------------------------------------------

    private class Recorder {
        val syncs = mutableListOf<Long>()
        val scheduled = mutableListOf<Pair<Long, () -> Unit>>()
    }

    private fun loop(recorder: Recorder, periodMs: Long = 5_000L) = AutoRegisterLoop(
        periodMs = periodMs,
        sync = { recorder.syncs.add(recorder.syncs.size.toLong()) },
        schedule = { delayMs, task -> recorder.scheduled += delayMs to task },
    )

    @Test
    fun `start syncs immediately and schedules the next pass`() {
        val recorder = Recorder()

        loop(recorder).start()

        // The registration must not wait a period: an IDE whose MCP server is
        // already running registers during startup.
        assertEquals(1, recorder.syncs.size)
        assertEquals(1, recorder.scheduled.size)
        assertEquals(5_000L, recorder.scheduled[0].first)
    }

    @Test
    fun `start is idempotent so a second project window adds no timer`() {
        val recorder = Recorder()
        val loop = loop(recorder)

        loop.start()
        loop.start()
        loop.start()

        assertEquals(1, recorder.syncs.size)
        assertEquals(1, recorder.scheduled.size)
    }

    @Test
    fun `every tick syncs again and re-arms exactly one timer`() {
        val recorder = Recorder()
        loop(recorder).start()

        recorder.scheduled[0].second()
        assertEquals(2, recorder.syncs.size)
        assertEquals(2, recorder.scheduled.size)

        recorder.scheduled[1].second()
        assertEquals(3, recorder.syncs.size)
        assertEquals(3, recorder.scheduled.size)
        // The renewal never stacks: one pending timer at a time.
        assertEquals(5_000L, recorder.scheduled[2].first)
    }

    @Test
    fun `a pass that throws does not stop the renewal`() {
        val recorder = Recorder()
        var failNext = true
        val loop = AutoRegisterLoop(
            periodMs = 5_000L,
            sync = {
                recorder.syncs.add(recorder.syncs.size.toLong())
                if (failNext) {
                    failNext = false
                    throw IllegalStateException("discovery record unreadable")
                }
            },
            schedule = { delayMs, task -> recorder.scheduled += delayMs to task },
        )

        loop.start()
        // The service wraps its sync in runCatching, so a throwing pass must
        // still leave the next one scheduled — otherwise one bad tick would
        // silently end automatic registration for the whole IDE session.
        assertEquals(1, recorder.scheduled.size)
        recorder.scheduled[0].second()
        assertEquals(2, recorder.syncs.size)
        assertEquals(2, recorder.scheduled.size)
    }

    @Test
    fun `the service exposes the poll period it runs at`() {
        // The extension polls the file every 3s; the plugin writes it every
        // 5s. Pinning the plugin side keeps a silent change from turning
        // "recovers by itself" into "recovers eventually".
        assertEquals(5L, PiJetbrainsMcpAutoRegister.POLL_SECONDS)
        assertNull(null)
    }
}
