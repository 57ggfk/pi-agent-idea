package dev.pi.agent.manage

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ReadAction
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.project.Project
import com.intellij.openapi.projectRoots.ProjectJdkTable
import com.intellij.openapi.roots.ProjectRootManager
import dev.pi.agent.process.OsProcess
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Maven / Gradle build environment facts (Issue #41, phase 1).
 *
 * The same collected facts feed both consumers:
 *  - [tiers] → [PiEnvSnapshot] → `pi-ide-env.json` → pi's system prompt;
 *  - [toJson] → `manage.env.buildTools` → the diagnostics environment card.
 *
 * Design constraints:
 *  - Pure data + pure functions: the full matrix (project files, wrapper, IDE
 *    model, JDK, home, local repo, missing plugin, probe failure) is unit
 *    tested without an IDE project or a real Maven/Gradle JVM.
 *  - The synchronous path never spawns a process. IDE model reads go through
 *    reflection over the optional Maven/Gradle plugins' public APIs and degrade
 *    when the plugin is absent.
 *  - Version probing is a last resort, runs on a pooled thread with a timeout,
 *    and is cached per executable in [PiIdeEnvState]. Probe results land on the
 *    next snapshot refresh, so neither the UI nor a prompt turn waits for a JVM.
 *  - [ToolFacts] is deliberately generic so Python / WebStorm stacks can add
 *    entries later without touching the snapshot injection chain.
 */
object PiBuildEnv {
    private val LOG = Logger.getInstance(PiBuildEnv::class.java)

    const val MAVEN = "maven"
    const val GRADLE = "gradle"

    internal const val PROBE_TTL_MS = 10 * 60_000L
    internal const val PROBE_FAIL_TTL_MS = 2 * 60_000L
    private const val PROBE_TIMEOUT_SECONDS = 10L

    /** Facts read from the project root files (existence + wrapper properties). */
    data class ProjectSignals(
        val markers: List<String> = emptyList(),
        val maven: Boolean = false,
        val gradle: Boolean = false,
        val mavenWrapper: Boolean = false,
        val mavenWrapperPath: String? = null,
        val mavenWrapperVersion: String? = null,
        val gradleWrapper: Boolean = false,
        val gradleWrapperPath: String? = null,
        val gradleWrapperVersion: String? = null,
    )

    /** Plain project SDK facts (no IDE class leaks into the pure functions). */
    data class SdkFacts(val name: String, val version: String = "", val home: String = "")

    /** The JDK a build tool will use, with where the fact came from. */
    data class JdkFacts(val name: String, val version: String, val home: String, val source: String) {
        fun display(): String = buildString {
            append(name)
            if (version.isNotBlank()) append(" (").append(version).append(")")
        }
    }

    /** Facts collected reflectively from the optional Maven plugin. */
    data class MavenIdeFacts(
        val pluginAvailable: Boolean = false,
        val projectDetected: Boolean = false,
        val projectCount: Int? = null,
        val rootProject: String? = null,
        val home: String? = null,
        val localRepo: String? = null,
        val jreName: String? = null,
        val failed: Boolean = false,
        val note: String? = null,
    )

    /** Facts collected reflectively from the optional Gradle plugin. */
    data class GradleIdeFacts(
        val pluginAvailable: Boolean = false,
        val projectDetected: Boolean = false,
        val projectCount: Int? = null,
        val rootProject: String? = null,
        val home: String? = null,
        val userHome: String? = null,
        val version: String? = null,
        val jvmSpec: String? = null,
        val failed: Boolean = false,
        val note: String? = null,
    )

    /** Unified build-tool facts; new stacks add entries, not new plumbing. */
    data class ToolFacts(
        val id: String,
        val name: String,
        val detected: Boolean,
        val wrapper: Boolean = false,
        val wrapperPath: String = "",
        val wrapperVersion: String = "",
        val home: String = "",
        val homeSource: String = "",
        val version: String = "",
        val versionSource: String = "",
        val jdk: String = "",
        val jdkHome: String = "",
        val jdkSource: String = "",
        val localRepo: String = "",
        val localRepoSource: String = "",
        val gradleUserHome: String = "",
        val gradleUserHomeSource: String = "",
        val projectCount: Int? = null,
        val rootProject: String = "",
        val modelSource: String = "",
        val markers: List<String> = emptyList(),
        val degraded: Boolean = false,
        val note: String = "",
        val probing: Boolean = false,
    )

    data class BuildEnvSnapshot(
        val maven: ToolFacts? = null,
        val gradle: ToolFacts? = null,
    ) {
        fun tools(): List<ToolFacts> = listOfNotNull(maven, gradle)
    }

    data class CachedProbe(val version: String?, val atMs: Long)

    private data class ProbeDecision(val version: String?, val pending: Boolean)

    // ---------------------------------------------------------------------
    // Pure parsing / scanning
    // ---------------------------------------------------------------------

    /** Extracts the pinned version from a Maven / Gradle wrapper `distributionUrl`. */
    fun parseWrapperVersion(toolId: String, distributionUrl: String?): String? {
        val url = distributionUrl?.trim()?.replace("\\:", ":")?.takeIf { it.isNotEmpty() } ?: return null
        return when (toolId) {
            MAVEN ->
                Regex("""apache-maven-([0-9][A-Za-z0-9._-]*?)-bin\.zip""").find(url)?.groupValues?.get(1)
                    ?: Regex("""/([0-9][A-Za-z0-9._-]*)/[^/]+\.zip""").find(url)?.groupValues?.get(1)
            GRADLE ->
                Regex("""gradle-([0-9][A-Za-z0-9._-]*?)-(?:bin|all)\.zip""").find(url)?.groupValues?.get(1)
            else -> null
        }
    }

    /** Infers a tool version from a home path like `apache-maven-3.9.9` / `gradle-8.14.4`. */
    fun versionFromHome(toolId: String, home: String?): String? {
        val name = home?.trim()?.trimEnd('/', '\\')?.substringAfterLast('/')?.substringAfterLast('\\')
            ?.takeIf { it.isNotEmpty() } ?: return null
        return when (toolId) {
            MAVEN ->
                Regex("""apache-maven-([0-9][A-Za-z0-9._-]*)""").find(name)?.groupValues?.get(1)
                    ?: Regex("""^maven-([0-9][A-Za-z0-9._-]*)""").find(name)?.groupValues?.get(1)
            GRADLE -> Regex("""gradle-([0-9][A-Za-z0-9._-]*)""").find(name)?.groupValues?.get(1)
            else -> null
        }
    }

    /** Parses `mvn -v` / `gradle --version` output; unparseable output is null. */
    fun parseProbeVersion(toolId: String, output: String): String? = when (toolId) {
        MAVEN -> Regex("""(?m)^\s*Apache Maven\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        GRADLE -> Regex("""(?m)^\s*Gradle\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        else -> null
    }

    /**
     * Reads `<localRepository>` from `~/.m2/settings.xml`. Comments are stripped
     * first so a commented-out value cannot win; `~` and `${user.home}` expand.
     */
    fun localRepositoryFromSettings(xml: String?, homeDir: String): String? {
        if (xml.isNullOrBlank()) return null
        val stripped = xml.replace(Regex("""<!--.*?-->""", RegexOption.DOT_MATCHES_ALL), "")
        val raw = Regex("""<localRepository>\s*([^<]+?)\s*</localRepository>""")
            .find(stripped)
            ?.groupValues
            ?.get(1)
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: return null
        return expandPath(raw, homeDir)
    }

    /** Reads `org.gradle.java.home` from a `gradle.properties` file. */
    internal fun gradleJavaHomeFromProperties(text: String?, homeDir: String): String? {
        if (text.isNullOrBlank()) return null
        val raw = Regex("""(?m)^\s*org\.gradle\.java\.home\s*=\s*(.+?)\s*$""")
            .find(text)
            ?.groupValues
            ?.get(1)
            ?.trim()
            ?.trim('"', '\'')
            ?.takeIf { it.isNotEmpty() }
            ?: return null
        return expandPath(raw, homeDir)
    }

    private fun expandPath(raw: String, homeDir: String): String {
        var path = raw.trim().trim('"')
        if (homeDir.isNotBlank()) {
            path = path.replace("\${user.home}", homeDir)
            path = when {
                path == "~" -> homeDir
                path.startsWith("~/") || path.startsWith("~\\") -> File(homeDir, path.substring(2)).path
                else -> path
            }
        }
        return path
    }

    /** Scans the project root for Maven / Gradle markers, wrappers and wrapper versions. */
    fun scanProject(root: File): ProjectSignals {
        if (!root.isDirectory) return ProjectSignals()
        val markers = buildList {
            listOf(
                "pom.xml",
                "build.gradle",
                "build.gradle.kts",
                "settings.gradle",
                "settings.gradle.kts",
            ).forEach { name -> if (File(root, name).isFile) add(name) }
        }
        val hasPom = "pom.xml" in markers
        val hasGradle = markers.any { it.startsWith("build.gradle") || it.startsWith("settings.gradle") }

        val mavenWrapperPath = when {
            File(root, "mvnw").isFile -> "mvnw"
            File(root, "mvnw.cmd").isFile -> "mvnw.cmd"
            else -> null
        }
        val mavenWrapperVersion = parseWrapperVersion(
            MAVEN,
            readProperty(File(root, ".mvn/wrapper/maven-wrapper.properties"), "distributionUrl"),
        )
        val gradleWrapperPath = when {
            File(root, "gradlew").isFile -> "gradlew"
            File(root, "gradlew.bat").isFile -> "gradlew.bat"
            else -> null
        }
        val gradleWrapperVersion = parseWrapperVersion(
            GRADLE,
            readProperty(File(root, "gradle/wrapper/gradle-wrapper.properties"), "distributionUrl"),
        )

        val mavenWrapper = mavenWrapperPath != null
        val gradleWrapper = gradleWrapperPath != null
        return ProjectSignals(
            markers = markers,
            maven = hasPom || mavenWrapper || mavenWrapperVersion != null,
            gradle = hasGradle || gradleWrapper || gradleWrapperVersion != null,
            mavenWrapper = mavenWrapper,
            mavenWrapperPath = mavenWrapperPath,
            mavenWrapperVersion = mavenWrapperVersion,
            gradleWrapper = gradleWrapper,
            gradleWrapperPath = gradleWrapperPath,
            gradleWrapperVersion = gradleWrapperVersion,
        )
    }

    private fun readProperty(file: File, key: String): String? = runCatching {
        if (!file.isFile) return null
        file.readLines()
            .asSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") && !it.startsWith("!") }
            .firstOrNull { it.startsWith("$key=") || it.startsWith("$key =") }
            ?.substringAfter('=')
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
    }.getOrNull()

    // ---------------------------------------------------------------------
    // Pure combination
    // ---------------------------------------------------------------------

    /**
     * Resolves the JDK a build tool will use.
     *
     * [jvmSpec] is the raw Maven runner JRE / Gradle JVM value:
     * `#USE_PROJECT_JDK`, `#JAVA_HOME`, `#JAVA_INTERNAL`, `#GRADLE_LOCAL_JAVA_HOME`,
     * a named SDK from [ProjectJdkTable], or empty. Missing named SDKs keep the
     * configured name visible and say it was not found — never silently blank.
     */
    fun resolveJdk(
        jvmSpec: String?,
        projectSdk: SdkFacts?,
        env: Map<String, String>,
        lookupJdk: (String) -> SdkFacts? = { null },
        sourcePrefix: String,
        localJavaHome: String? = null,
    ): JdkFacts? {
        val spec = jvmSpec?.trim().orEmpty()
        val project = projectSdk
            ?.takeIf { it.name.isNotBlank() || it.home.isNotBlank() }
            ?.let { JdkFacts(it.name.ifBlank { "Project SDK" }, it.version, it.home, "$sourcePrefix → project SDK") }
        val javaHome = env["JAVA_HOME"]
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.let { JdkFacts("JAVA_HOME", "", it, "$sourcePrefix → JAVA_HOME") }
        fun fallback(): JdkFacts? = project ?: javaHome

        return when {
            spec.isEmpty() -> fallback()
            spec == "#USE_PROJECT_JDK" -> project ?: javaHome
            spec == "#JAVA_HOME" -> javaHome ?: project
            spec == "#JAVA_INTERNAL" -> JdkFacts("IDE internal JRE", "", "", "$sourcePrefix → internal JRE")
            spec == "#GRADLE_LOCAL_JAVA_HOME" ->
                localJavaHome
                    ?.takeIf { it.isNotBlank() }
                    ?.let {
                        JdkFacts(
                            File(it).name.ifBlank { "Gradle local Java home" },
                            "",
                            it,
                            "$sourcePrefix → gradle.properties org.gradle.java.home",
                        )
                    }
                    ?: fallback()
            else -> {
                val looked = runCatching { lookupJdk(spec) }.getOrNull()
                when {
                    looked != null ->
                        JdkFacts(looked.name.ifBlank { spec }, looked.version, looked.home, sourcePrefix)
                    File(spec).isDirectory ->
                        JdkFacts(File(spec).name, "", spec, "$sourcePrefix → path")
                    else ->
                        JdkFacts(spec, "", "", "$sourcePrefix (SDK not found)")
                }
            }
        }
    }

    fun combineMaven(
        signals: ProjectSignals,
        ide: MavenIdeFacts?,
        env: Map<String, String>,
        projectSdk: SdkFacts?,
        settingsXml: String?,
        probeVersion: String?,
        probing: Boolean,
        homeDir: String,
        lookupJdk: (String) -> SdkFacts? = { null },
    ): ToolFacts? {
        if (!signals.maven && ide?.projectDetected != true) return null
        val name = "Maven"
        val ideHome = ide?.home?.takeIf { it.isNotBlank() }
        val envMavenHome = env["MAVEN_HOME"]?.takeIf { it.isNotBlank() }
        val envM2Home = env["M2_HOME"]?.takeIf { it.isNotBlank() }
        val home = ideHome ?: envMavenHome ?: envM2Home.orEmpty()
        val homeSource = when {
            ideHome != null -> "IDE Maven settings"
            envMavenHome != null -> "MAVEN_HOME"
            envM2Home != null -> "M2_HOME"
            else -> ""
        }

        val ideRepo = ide?.localRepo?.takeIf { it.isNotBlank() }
        val settingsRepo = localRepositoryFromSettings(settingsXml, homeDir)
        val localRepo = ideRepo
            ?: settingsRepo
            ?: File(File(homeDir.ifBlank { "." }, ".m2"), "repository").absolutePath
        val localRepoSource = when {
            ideRepo != null -> "IDE Maven settings"
            settingsRepo != null -> "~/.m2/settings.xml"
            else -> "default"
        }

        val wrapperVersion = signals.mavenWrapperVersion?.takeIf { it.isNotBlank() }
        val homeVersion = versionFromHome(MAVEN, home)
        val probe = probeVersion?.takeIf { it.isNotBlank() }
        val version = wrapperVersion ?: homeVersion ?: probe.orEmpty()
        val versionSource = when {
            wrapperVersion != null -> "wrapper properties"
            homeVersion != null -> "home path"
            probe != null -> "mvn -v"
            else -> ""
        }
        val usingProbe = wrapperVersion == null && homeVersion == null && probe != null
        val probingNow = probing && (version.isBlank() || usingProbe)

        val jdk = resolveJdk(ide?.jreName, projectSdk, env, lookupJdk, "Maven runner JRE")
        val modelSource = if (ide?.projectDetected == true) "IDE Maven model" else "project files"
        val degraded = !(ide?.pluginAvailable == true) || ide.failed || ide.projectDetected != true
        val note = buildNote(
            name = name,
            pluginAvailable = ide?.pluginAvailable == true,
            failed = ide?.failed == true,
            projectLinked = ide?.projectDetected == true,
            extra = ide?.note,
        )

        return ToolFacts(
            id = MAVEN,
            name = name,
            detected = true,
            wrapper = signals.mavenWrapper,
            wrapperPath = signals.mavenWrapperPath.orEmpty(),
            wrapperVersion = signals.mavenWrapperVersion.orEmpty(),
            home = home,
            homeSource = homeSource,
            version = version,
            versionSource = versionSource,
            jdk = jdk?.display().orEmpty(),
            jdkHome = jdk?.home.orEmpty(),
            jdkSource = jdk?.source.orEmpty(),
            localRepo = localRepo,
            localRepoSource = localRepoSource,
            projectCount = ide?.projectCount,
            rootProject = ide?.rootProject.orEmpty(),
            modelSource = modelSource,
            markers = signals.markers,
            degraded = degraded,
            note = note,
            probing = probingNow,
        )
    }

    fun combineGradle(
        signals: ProjectSignals,
        ide: GradleIdeFacts?,
        env: Map<String, String>,
        projectSdk: SdkFacts?,
        probeVersion: String?,
        probing: Boolean,
        homeDir: String,
        lookupJdk: (String) -> SdkFacts? = { null },
        gradleJavaHome: String? = null,
    ): ToolFacts? {
        if (!signals.gradle && ide?.projectDetected != true) return null
        val name = "Gradle"
        val ideHome = ide?.home?.takeIf { it.isNotBlank() }
        val envHome = env["GRADLE_HOME"]?.takeIf { it.isNotBlank() }
        val home = ideHome ?: envHome.orEmpty()
        val homeSource = when {
            ideHome != null -> "IDE Gradle settings"
            envHome != null -> "GRADLE_HOME"
            else -> ""
        }

        val ideUserHome = ide?.userHome?.takeIf { it.isNotBlank() }
        val envUserHome = env["GRADLE_USER_HOME"]?.takeIf { it.isNotBlank() }
        val gradleUserHome = ideUserHome
            ?: envUserHome
            ?: File(homeDir.ifBlank { "." }, ".gradle").absolutePath
        val gradleUserHomeSource = when {
            ideUserHome != null -> "IDE Gradle settings"
            envUserHome != null -> "GRADLE_USER_HOME"
            else -> "default"
        }

        val ideVersion = ide?.version?.takeIf { it.isNotBlank() }
        val wrapperVersion = signals.gradleWrapperVersion?.takeIf { it.isNotBlank() }
        val homeVersion = versionFromHome(GRADLE, home)
        val probe = probeVersion?.takeIf { it.isNotBlank() }
        val version = ideVersion ?: wrapperVersion ?: homeVersion ?: probe.orEmpty()
        val versionSource = when {
            ideVersion != null -> "IDE Gradle model"
            wrapperVersion != null -> "wrapper properties"
            homeVersion != null -> "home path"
            probe != null -> "gradle --version"
            else -> ""
        }
        val usingProbe = ideVersion == null && wrapperVersion == null && homeVersion == null && probe != null
        val probingNow = probing && (version.isBlank() || usingProbe)

        val jdk = resolveJdk(
            jvmSpec = ide?.jvmSpec,
            projectSdk = projectSdk,
            env = env,
            lookupJdk = lookupJdk,
            sourcePrefix = "Gradle JVM",
            localJavaHome = gradleJavaHome,
        )
        val modelSource = if (ide?.projectDetected == true) "IDE Gradle model" else "project files"
        val degraded = !(ide?.pluginAvailable == true) || ide.failed || ide.projectDetected != true
        val note = buildNote(
            name = name,
            pluginAvailable = ide?.pluginAvailable == true,
            failed = ide?.failed == true,
            projectLinked = ide?.projectDetected == true,
            extra = ide?.note,
        )

        return ToolFacts(
            id = GRADLE,
            name = name,
            detected = true,
            wrapper = signals.gradleWrapper,
            wrapperPath = signals.gradleWrapperPath.orEmpty(),
            wrapperVersion = signals.gradleWrapperVersion.orEmpty(),
            home = home,
            homeSource = homeSource,
            version = version,
            versionSource = versionSource,
            jdk = jdk?.display().orEmpty(),
            jdkHome = jdk?.home.orEmpty(),
            jdkSource = jdk?.source.orEmpty(),
            gradleUserHome = gradleUserHome,
            gradleUserHomeSource = gradleUserHomeSource,
            projectCount = ide?.projectCount,
            rootProject = ide?.rootProject.orEmpty(),
            modelSource = modelSource,
            markers = signals.markers,
            degraded = degraded,
            note = note,
            probing = probingNow,
        )
    }

    private fun buildNote(
        name: String,
        pluginAvailable: Boolean,
        failed: Boolean,
        projectLinked: Boolean,
        extra: String?,
    ): String {
        val generated = when {
            !pluginAvailable -> "$name plugin unavailable — facts from project files and environment only"
            failed -> "$name IDE model read failed — facts from project files and environment only"
            !projectLinked -> "$name project not linked in the IDE — facts from project files and environment only"
            else -> ""
        }
        return listOfNotNull(extra?.takeIf { it.isNotBlank() }, generated.takeIf { it.isNotBlank() })
            .joinToString("; ")
    }

    // ---------------------------------------------------------------------
    // Rendering: snapshot tiers + diagnostics JSON
    // ---------------------------------------------------------------------

    private fun from(source: String): String = if (source.isBlank()) "" else " (from $source)"

    /** Snapshot tiers for detected tools; undetected tools add no tier. */
    fun tiers(snapshot: BuildEnvSnapshot): List<PiEnvSnapshot.Tier> =
        snapshot.tools().filter { it.detected }.map { facts ->
            val lines = buildList {
                if (facts.markers.isNotEmpty()) add("Project files: ${facts.markers.joinToString(", ")}")
                if (facts.wrapper) {
                    val version = facts.wrapperVersion.takeIf { it.isNotBlank() }?.let { " (version $it)" } ?: ""
                    add("${facts.name} wrapper: ${facts.wrapperPath}$version")
                } else {
                    add("${facts.name} wrapper: none")
                }
                if (facts.home.isNotBlank()) add("${facts.name} home: ${facts.home}${from(facts.homeSource)}")
                if (facts.id == GRADLE && facts.gradleUserHome.isNotBlank()) {
                    add("Gradle user home: ${facts.gradleUserHome}${from(facts.gradleUserHomeSource)}")
                }
                if (facts.version.isNotBlank()) {
                    add("${facts.name} version: ${facts.version}${from(facts.versionSource)}")
                } else {
                    add("${facts.name} version: unknown")
                }
                if (facts.jdk.isNotBlank()) {
                    val at = facts.jdkHome.takeIf { it.isNotBlank() }?.let { " at $it" } ?: ""
                    add("JDK: ${facts.jdk}$at${from(facts.jdkSource)}")
                }
                if (facts.id == MAVEN && facts.localRepo.isNotBlank()) {
                    add("Maven local repository: ${facts.localRepo}${from(facts.localRepoSource)}")
                }
                val model = when {
                    facts.projectCount != null ->
                        "${facts.projectCount} project${if (facts.projectCount == 1) "" else "s"}" +
                            (facts.rootProject.takeIf { it.isNotBlank() }?.let { ", root $it" } ?: "")
                    facts.modelSource.startsWith("IDE") -> "detected"
                    else -> "not imported in the IDE"
                }
                add("${facts.name} project model: $model${from(facts.modelSource)}")
                if (facts.note.isNotBlank()) add("Note: ${facts.note}")
            }
            PiEnvSnapshot.Tier(facts.id, "${facts.name} build environment", lines)
        }

    fun toJson(facts: ToolFacts): JsonObject = buildJsonObject {
        put("id", facts.id)
        put("name", facts.name)
        put("detected", facts.detected)
        put("wrapper", facts.wrapper)
        put("wrapperPath", facts.wrapperPath)
        put("wrapperVersion", facts.wrapperVersion)
        put("home", facts.home)
        put("homeSource", facts.homeSource)
        put("version", facts.version)
        put("versionSource", facts.versionSource)
        put("jdk", facts.jdk)
        put("jdkHome", facts.jdkHome)
        put("jdkSource", facts.jdkSource)
        put("localRepo", facts.localRepo)
        put("gradleUserHome", facts.gradleUserHome)
        put("projectCount", facts.projectCount?.let { JsonPrimitive(it) } ?: JsonNull)
        put("rootProject", facts.rootProject)
        put("modelSource", facts.modelSource)
        put("degraded", facts.degraded)
        put("note", facts.note)
        put("probing", facts.probing)
    }

    fun diagnosticsJson(snapshot: BuildEnvSnapshot): JsonArray = buildJsonArray {
        snapshot.tools().forEach { add(toJson(it)) }
    }

    // ---------------------------------------------------------------------
    // IDE model collection (reflection over optional plugins)
    // ---------------------------------------------------------------------

    private fun invokeStatic(className: String, methodName: String, project: Project): Any? {
        val cls = Class.forName(className)
        val method = cls.getMethod(methodName, Project::class.java)
        runCatching { method.isAccessible = true }
        return method.invoke(null, project)
    }

    private fun zeroArg(target: Any?, name: String): Any? {
        if (target == null) return null
        return runCatching {
            val method = target.javaClass.methods.firstOrNull { it.name == name && it.parameterCount == 0 }
                ?: return@runCatching null
            runCatching { method.isAccessible = true }
            method.invoke(target)
        }.getOrNull()
    }

    private fun zeroArgString(target: Any?, name: String): String? =
        (zeroArg(target, name) as? String)?.takeIf { it.isNotBlank() }

    private fun zeroArgBool(target: Any?, name: String): Boolean =
        zeroArg(target, name) as? Boolean ?: false

    private fun zeroArgList(target: Any?, name: String): List<*> =
        (zeroArg(target, name) as? Collection<*>)?.toList().orEmpty()

    internal fun samePath(a: String?, b: String?): Boolean {
        if (a.isNullOrBlank() || b.isNullOrBlank()) return false
        val fa = runCatching { File(a).canonicalFile }.getOrElse { File(a).absoluteFile }
        val fb = runCatching { File(b).canonicalFile }.getOrElse { File(b).absoluteFile }
        return if (OsProcess.isWindows) fa.path.equals(fb.path, ignoreCase = true) else fa.path == fb.path
    }

    private fun isUnderBase(path: String?, basePath: String?): Boolean {
        if (path.isNullOrBlank() || basePath.isNullOrBlank()) return false
        if (samePath(path, basePath)) return true
        val p = runCatching { File(path).canonicalFile }.getOrElse { File(path).absoluteFile }.path
        val b = runCatching { File(basePath).canonicalFile }.getOrElse { File(basePath).absoluteFile }.path
        val sep = File.separator
        return if (OsProcess.isWindows) {
            p.lowercase().startsWith(b.lowercase().trimEnd('\\', '/') + sep)
        } else {
            p.startsWith(b.trimEnd('/') + sep)
        }
    }

    internal fun readMavenIde(project: Project, basePath: String?): MavenIdeFacts {
        val pluginAvailable = runCatching {
            Class.forName("org.jetbrains.idea.maven.project.MavenProjectsManager")
        }.isSuccess
        if (!pluginAvailable) return MavenIdeFacts(pluginAvailable = false)
        return runCatching {
            ReadAction.compute<MavenIdeFacts, Exception> {
                val manager = invokeStatic("org.jetbrains.idea.maven.project.MavenProjectsManager", "getInstance", project)
                    ?: return@compute MavenIdeFacts(pluginAvailable = true, failed = true)
                val projects = zeroArgList(manager, "getProjects")
                val mavenized = zeroArgBool(manager, "isMavenizedProject") ||
                    zeroArgBool(manager, "hasProjects") ||
                    projects.isNotEmpty()
                val general = zeroArg(manager, "getGeneralSettings")
                val home = zeroArgString(general, "getMavenHome")
                val localRepo = (zeroArg(general, "getEffectiveLocalRepository") as? File)?.absolutePath
                    ?: zeroArgString(general, "getLocalRepository")
                val root = projects.firstOrNull { p ->
                    samePath(zeroArgString(p, "getDirectory"), basePath)
                } ?: projects.firstOrNull()
                val rootId = root?.let { p ->
                    val id = zeroArg(p, "getMavenId")
                    listOf("getGroupId", "getArtifactId", "getVersion")
                        .mapNotNull { zeroArgString(id, it)?.takeIf { v -> v != "unknown" } }
                        .joinToString(":")
                        .takeIf { it.isNotBlank() }
                }
                val jreName = runCatching {
                    val runner = invokeStatic("org.jetbrains.idea.maven.execution.MavenRunner", "getInstance", project)
                    zeroArgString(zeroArg(runner, "getSettings"), "getJreName")
                }.getOrNull()
                MavenIdeFacts(
                    pluginAvailable = true,
                    projectDetected = mavenized,
                    projectCount = projects.size.takeIf { it > 0 },
                    rootProject = rootId,
                    home = home,
                    localRepo = localRepo,
                    jreName = jreName,
                )
            }
        }.getOrElse {
            LOG.warn("maven IDE model read failed (degrading): ${it.message}")
            MavenIdeFacts(pluginAvailable = true, failed = true)
        }
    }

    internal fun readGradleIde(project: Project, basePath: String?): GradleIdeFacts {
        val pluginAvailable = runCatching {
            Class.forName("org.jetbrains.plugins.gradle.settings.GradleSettings")
        }.isSuccess
        if (!pluginAvailable) return GradleIdeFacts(pluginAvailable = false)
        return runCatching {
            ReadAction.compute<GradleIdeFacts, Exception> {
                val settings = invokeStatic("org.jetbrains.plugins.gradle.settings.GradleSettings", "getInstance", project)
                    ?: return@compute GradleIdeFacts(pluginAvailable = true, failed = true)
                val linked = zeroArgList(settings, "getLinkedProjectsSettings")
                val underBase = linked.filter { ps ->
                    isUnderBase(zeroArgString(ps, "getExternalProjectPath"), basePath)
                }
                val relevant = underBase.ifEmpty { linked }
                val chosen = underBase.firstOrNull { ps ->
                    samePath(zeroArgString(ps, "getExternalProjectPath"), basePath)
                } ?: underBase.firstOrNull() ?: linked.firstOrNull()
                val distType = chosen?.let { zeroArg(it, "getDistributionType")?.toString() }
                val gradleHome = chosen?.let { ps ->
                    val home = zeroArgString(ps, "getGradleHome")
                    if (home != null && distType != "WRAPPED" && distType != "DEFAULT_WRAPPED") home else null
                }
                val version = chosen?.let { ps ->
                    runCatching {
                        val resolved = zeroArg(ps, "resolveGradleVersion")
                        zeroArgString(resolved, "getVersion")
                    }.getOrNull()
                }
                val jvmSpec = chosen?.let { zeroArgString(it, "getGradleJvm") }
                val userHome = zeroArgString(settings, "getServiceDirectoryPath")
                val rootProject = basePath?.takeIf { it.isNotBlank() }?.let { File(it).name }
                    ?: chosen?.let { zeroArgString(it, "getExternalProjectPath")?.let { p -> File(p).name } }
                GradleIdeFacts(
                    pluginAvailable = true,
                    projectDetected = linked.isNotEmpty(),
                    projectCount = relevant.size.takeIf { it > 0 },
                    rootProject = rootProject,
                    home = gradleHome,
                    userHome = userHome,
                    version = version,
                    jvmSpec = jvmSpec,
                )
            }
        }.getOrElse {
            LOG.warn("gradle IDE model read failed (degrading): ${it.message}")
            GradleIdeFacts(pluginAvailable = true, failed = true)
        }
    }

    private fun lookupJdk(name: String): SdkFacts? = runCatching {
        ProjectJdkTable.getInstance().findJdk(name)?.let {
            SdkFacts(it.name, it.versionString ?: "", it.homePath ?: "")
        }
    }.getOrNull()

    // ---------------------------------------------------------------------
    // Synchronous collection + async cached version probing
    // ---------------------------------------------------------------------

    /**
     * Collects the build environment for [project]. The synchronous path reads
     * project files, environment variables and the IDE model only — no process
     * is spawned here. Unknown versions schedule a background probe.
     */
    fun collect(
        project: Project,
        state: PiIdeEnvState,
        env: Map<String, String> = System.getenv(),
    ): BuildEnvSnapshot {
        val basePath = project.basePath
        val root = basePath?.takeIf { it.isNotBlank() }?.let(::File)
        val signals = runCatching { root?.let(::scanProject) }.getOrNull() ?: ProjectSignals()
        val homeDir = System.getProperty("user.home") ?: ""
        val mavenIde = runCatching { readMavenIde(project, basePath) }
            .getOrElse {
                LOG.warn("maven IDE model probe failed (degrading): ${it.message}")
                MavenIdeFacts(pluginAvailable = true, failed = true)
            }
        val gradleIde = runCatching { readGradleIde(project, basePath) }
            .getOrElse {
                LOG.warn("gradle IDE model probe failed (degrading): ${it.message}")
                GradleIdeFacts(pluginAvailable = true, failed = true)
            }
        val projectSdk = runCatching {
            ReadAction.compute<SdkFacts?, Exception> {
                ProjectRootManager.getInstance(project).projectSdk?.let {
                    SdkFacts(it.name, it.versionString ?: "", it.homePath ?: "")
                }
            }
        }.getOrNull()
        val settingsXml = runCatching {
            File(File(homeDir, ".m2"), "settings.xml").takeIf { it.isFile }?.readText()
        }.getOrNull()
        val gradleJavaHome = runCatching {
            root?.let { File(it, "gradle.properties").takeIf { f -> f.isFile }?.readText() }
        }.getOrNull()?.let { gradleJavaHomeFromProperties(it, homeDir) }

        val now = System.currentTimeMillis()
        val mavenHomeForProbe = mavenIde.home?.takeIf { it.isNotBlank() }
            ?: env["MAVEN_HOME"]?.takeIf { it.isNotBlank() }
            ?: env["M2_HOME"]?.takeIf { it.isNotBlank() }
        val gradleHomeForProbe = gradleIde.home?.takeIf { it.isNotBlank() }
            ?: env["GRADLE_HOME"]?.takeIf { it.isNotBlank() }
        val mavenProbe = probeDecision(MAVEN, mavenHomeForProbe, env, state, now)
        val gradleProbe = probeDecision(GRADLE, gradleHomeForProbe, env, state, now)

        val maven = runCatching {
            ReadAction.compute<ToolFacts?, Exception> {
                combineMaven(
                    signals = signals,
                    ide = mavenIde,
                    env = env,
                    projectSdk = projectSdk,
                    settingsXml = settingsXml,
                    probeVersion = mavenProbe.version,
                    probing = mavenProbe.pending,
                    homeDir = homeDir,
                    lookupJdk = ::lookupJdk,
                )
            }
        }.onFailure { LOG.warn("maven build env failed (degrading): ${it.message}") }.getOrNull()
        val gradle = runCatching {
            ReadAction.compute<ToolFacts?, Exception> {
                combineGradle(
                    signals = signals,
                    ide = gradleIde,
                    env = env,
                    projectSdk = projectSdk,
                    probeVersion = gradleProbe.version,
                    probing = gradleProbe.pending,
                    homeDir = homeDir,
                    lookupJdk = ::lookupJdk,
                    gradleJavaHome = gradleJavaHome,
                )
            }
        }.onFailure { LOG.warn("gradle build env failed (degrading): ${it.message}") }.getOrNull()

        val snapshot = BuildEnvSnapshot(maven = maven, gradle = gradle)
        maybeProbeVersions(project, state, snapshot, env)
        return snapshot
    }

    private fun probeDecision(
        toolId: String,
        home: String?,
        env: Map<String, String>,
        state: PiIdeEnvState,
        now: Long,
    ): ProbeDecision {
        val executable = probeExecutable(toolId, home, env, OsProcess.isWindows)
            ?: return ProbeDecision(null, false)
        val cached = state.buildVersionProbes[probeKey(toolId, executable)]
        val cachedVersion = cached?.version?.takeIf { it.isNotBlank() }
        val ttl = if (cachedVersion != null) PROBE_TTL_MS else PROBE_FAIL_TTL_MS
        val fresh = cached != null && now - cached.atMs < ttl
        return ProbeDecision(cachedVersion, !fresh)
    }

    private fun maybeProbeVersions(
        project: Project,
        state: PiIdeEnvState,
        snapshot: BuildEnvSnapshot,
        env: Map<String, String>,
    ) {
        val pending = snapshot.tools().filter { it.probing }
        if (pending.isEmpty()) return
        val app = ApplicationManager.getApplication() ?: return
        if (!state.buildProbeInFlight.compareAndSet(false, true)) return
        app.executeOnPooledThread {
            try {
                for (tool in pending) {
                    if (project.isDisposed) break
                    val executable = probeExecutable(
                        tool.id,
                        tool.home.ifBlank { null },
                        env,
                        OsProcess.isWindows,
                    ) ?: continue
                    val version = runCatching {
                        probeVersion(tool.id, executable, tool.jdkHome.ifBlank { null })
                    }.getOrNull()
                    state.buildVersionProbes[probeKey(tool.id, executable)] =
                        CachedProbe(version, System.currentTimeMillis())
                }
            } finally {
                state.buildProbeInFlight.set(false)
            }
            if (!project.isDisposed) {
                runCatching { PiIdeEnv.refreshSnapshot(project) }
                    .onFailure { LOG.warn("snapshot refresh after build probe failed: ${it.message}") }
            }
        }
    }

    internal fun probeKey(toolId: String, executable: String): String =
        "$toolId|${File(executable).absolutePath}"

    /**
     * Resolves the executable used for a version probe: home/bin → PATH.
     *
     * Wrapper scripts are deliberately NOT executed here: `mvnw -v` / `gradlew --version`
     * can download a Maven/Gradle distribution on a cold cache, which is far too heavy
     * for an environment probe. Wrapper versions come from `*-wrapper.properties`.
     */
    fun probeExecutable(
        toolId: String,
        home: String?,
        env: Map<String, String>,
        isWindows: Boolean,
    ): String? {
        val binNames = when (toolId) {
            MAVEN -> if (isWindows) listOf("mvn.cmd", "mvn.bat", "mvn.exe", "mvn") else listOf("mvn")
            GRADLE -> if (isWindows) listOf("gradle.bat", "gradle.cmd", "gradle.exe", "gradle") else listOf("gradle")
            else -> emptyList()
        }
        home?.takeIf { it.isNotBlank() }?.let { dir ->
            val bin = File(dir, "bin")
            for (name in binNames) {
                val file = File(bin, name)
                if (file.isFile) return file.absolutePath
            }
        }
        val pathDirs = env["PATH"]
            ?.split(File.pathSeparator)
            ?.map { it.trim().trim('"') }
            ?.filter { it.isNotEmpty() }
            .orEmpty()
        for (dir in pathDirs) {
            for (name in binNames) {
                val file = File(dir, name)
                if (file.isFile) return file.absolutePath
            }
        }
        return null
    }

    /** Version flag per tool. */
    fun probeArgs(toolId: String, executable: String): List<String> = when (toolId) {
        MAVEN -> listOf(executable, "-v")
        GRADLE -> listOf(executable, "--version")
        else -> listOf(executable, "--version")
    }

    /**
     * Runs one version probe. [runner] is injectable so tests pin the parsing
     * and command shape without starting a JVM.
     */
    internal fun probeVersion(
        toolId: String,
        executable: String,
        jdkHome: String? = null,
        runner: (ProcessBuilder, Long) -> CliResult = { pb, timeout ->
            PiCliRunner.runProcess(pb, timeout)
        },
    ): String? = runCatching {
        val pb = ProcessBuilder(OsProcess.launchCommand(probeArgs(toolId, executable)))
            .redirectErrorStream(true)
        val extraDirs = buildList {
            jdkHome?.takeIf { it.isNotBlank() }?.let { add(File(it, "bin").absolutePath) }
        }
        if (extraDirs.isNotEmpty()) OsProcess.augmentPathEnv(pb, extraDirs)
        jdkHome?.takeIf { it.isNotBlank() }?.let { pb.environment()["JAVA_HOME"] = it }
        val result = runner(pb, PROBE_TIMEOUT_SECONDS)
        if (!result.success) return@runCatching null
        parseProbeVersion(toolId, (result.stdout + "\n" + result.stderr).trim())
    }.getOrNull()

    /** Diagnostics payload for `manage.env.buildTools`; empty without a project. */
    fun diagnosticsJson(project: Project?): JsonArray {
        if (project == null || project.isDisposed) return JsonArray(emptyList())
        val state = runCatching { project.getService(PiIdeEnvState::class.java) }.getOrNull()
            ?: return JsonArray(emptyList())
        return runCatching { diagnosticsJson(collect(project, state)) }
            .onFailure { LOG.warn("build env diagnostics failed (degrading): ${it.message}") }
            .getOrElse { JsonArray(emptyList()) }
    }
}
