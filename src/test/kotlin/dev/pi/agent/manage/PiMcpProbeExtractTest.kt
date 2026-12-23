package dev.pi.agent.manage

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * 058 rework: the probe imports ./mcp-client-lite.mjs. If the extract step
 * forgets to copy it, every connection test dies with ERR_MODULE_NOT_FOUND.
 * Pin that both resources are bundled and extracted side by side.
 */
class PiMcpProbeExtractTest {
  @Test
  fun `both probe script and lite client are bundled as resources`() {
    val loader = PiMcpProbe::class.java.classLoader
    assertNotNull(loader.getResource("pi-mcp-probe/pi-mcp-probe.mjs"), "probe script bundled")
    assertNotNull(loader.getResource("pi-mcp-probe/mcp-client-lite.mjs"), "lite client bundled")
  }

  @Test
  fun `extracted probe imports the lite client that sits beside it`() {
    val script = PiMcpProbe.extractScript()
    assertNotNull(script)
    assertTrue(script.isFile)
    val lite = File(script.parentFile, "mcp-client-lite.mjs")
    assertTrue(lite.isFile, "lite client extracted beside the probe")
    // The extracted script must reference exactly the file we extracted.
    assertTrue(script.readText().contains("./mcp-client-lite.mjs"))
    assertTrue(lite.readText().contains("probeHttp"))
  }
}
