package dev.pi.agent.manage

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Pins the non-blocking backpressure rules behind R31 (rapid-click freeze fix). */
class PiMcpBackpressureTest {

    @Test
    fun `single-flight cache runs one job and serves cached value to concurrent callers`() {
        val cache = SingleFlightCache<String, String>()
        val runs = AtomicInteger(0)
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        var secondResult: String? = null

        val t1 = Thread {
            cache.runOrCached("k", { "busy-stub" }) {
                runs.incrementAndGet()
                entered.countDown()
                release.await(5, TimeUnit.SECONDS)
                "fresh-list"
            }
        }
        t1.start()
        assertTrue(entered.await(3, TimeUnit.SECONDS), "first job should be running")

        // Two more concurrent callers must NOT run `action` again — instant cached answer.
        val t2 = Thread {
            secondResult = cache.runOrCached("k", { cache.cached("k") ?: "no-cache" }) {
                runs.incrementAndGet()
                "unexpected-second-run"
            }
        }
        t2.start()
        t2.join(1000)
        assertEquals(1, runs.get(), "concurrent callers must never start a second slow job")
        release.countDown()
        t1.join(2000)

        // After first job finishes its value is cached for future callers.
        assertEquals("fresh-list", cache.cached("k"))
    }

    @Test
    fun `single-flight falls back to onConcurrent when no cache exists yet`() {
        val cache = SingleFlightCache<String, String>()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        var busyAnswer: String? = null
        val t = Thread {
            cache.runOrCached("cold", { "cold-stub" }) {
                entered.countDown()
                release.await(3, TimeUnit.SECONDS)
                "done"
            }
        }
        t.start()
        assertTrue(entered.await(2, TimeUnit.SECONDS))
        busyAnswer = cache.runOrCached("cold", { "cold-stub" }) { "should-not-run" }
        release.countDown()
        t.join(2000)
        assertEquals("cold-stub", busyAnswer)
    }

    @Test
    fun `limiter rejects above-permit work immediately and never leaks permits`() {
        val limiter = NonBlockingLimiter(2)
        val running = AtomicInteger(0)
        val peak = AtomicInteger(0)
        val release = CountDownLatch(1)
        val entered = CountDownLatch(2)
        val threads = (1..2).map {
            Thread {
                limiter.runOrReject({ "busy" }) {
                    val now = running.incrementAndGet()
                    peak.updateAndGet { prev -> maxOf(prev, now) }
                    entered.countDown()
                    release.await(3, TimeUnit.SECONDS)
                    running.decrementAndGet()
                    "ok"
                }
            }.also { it.start() }
        }
        assertTrue(entered.await(2, TimeUnit.SECONDS))
        // Third and fourth calls while 2 slots busy must be refused immediately.
        assertEquals("busy", limiter.runOrReject({ "busy" }) { "ran" })
        assertEquals("busy", limiter.runOrReject({ "busy" }) { "ran" })
        assertEquals(2, limiter.activeCount())
        release.countDown()
        threads.forEach { it.join(2000) }
        // Slots returned cleanly: new calls succeed again.
        assertEquals("ok-after", limiter.runOrReject({ "busy" }) { "ok-after" })
        assertEquals(0, limiter.activeCount())
    }
}
