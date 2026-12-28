package dev.pi.agent.manage

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Semaphore
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Non-blocking backpressure helpers for heavy MCP CLI/probe actions.
 *
 * Why not plain coroutine/mutex queuing: queuing a hundred slow child-process
 * jobs still runs all hundred jobs and pins IO threads. These two helpers
 * either reuse a cached result or reject excess work IMMEDIATELY.
 */

/** Single-flight runner per key: a concurrent call never starts a second run. */
internal class SingleFlightCache<K, V> {
    private val lock = ReentrantLock()
    private val cache = ConcurrentHashMap<K, V>()

    /**
     * Runs [action] once while no other run is in flight and caches its value.
     * A concurrent caller gets [onConcurrent] (typically the cached value or a
     * "busy" stub) without executing [action]. Always releases the lock.
     */
    fun runOrCached(key: K, onConcurrent: () -> V, action: () -> V): V {
        if (!lock.tryLock()) return onConcurrent()
        return try {
            action().also { cache[key] = it }
        } finally {
            lock.unlock()
        }
    }

    fun cached(key: K): V? = cache[key]
}

/** Fixed-size permit pool with fail-fast acquire (never waits for a slot). */
internal class NonBlockingLimiter(private val permits: Int) {
    private val semaphore = Semaphore(permits)
    private val active = java.util.concurrent.atomic.AtomicInteger(0)

    fun <T> runOrReject(onBusy: () -> T, block: () -> T): T {
        if (!semaphore.tryAcquire()) return onBusy()
        active.incrementAndGet()
        return try {
            block()
        } finally {
            active.decrementAndGet()
            semaphore.release()
        }
    }

    fun activeCount(): Int = active.get()
}
