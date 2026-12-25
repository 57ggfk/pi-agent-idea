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
 * Build environment facts (Issue #41): Maven / Gradle (phase 1), Python (phase 2),
 * and WebStorm JS/TS stacks (phase 3).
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
    const val PYTHON = "python"
    const val PIP = "pip"
    const val UV = "uv"
    const val POETRY = "poetry"
    const val CONDA = "conda"
    const val WEBSTORM = "webstorm"
    const val NPM = "npm"
    const val PNPM = "pnpm"
    const val YARN = "yarn"
    const val BUN = "bun"
    const val TYPESCRIPT = "typescript"

    internal val WEB_MANAGERS = setOf(NPM, PNPM, YARN, BUN)
    internal val WEB_BUILD_TOOLS = listOf("vite", "webpack", "next")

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
        // 041 phase 2: Python project markers.
        val python: Boolean = false,
        val pythonMarkers: List<String> = emptyList(),
        val pythonVenvPath: String? = null,
        val pythonVenvVersion: String? = null,
        val pythonVirtualenv: Boolean = false,
        val pythonVenvCreatedByUv: Boolean = false,
        val pythonCondaPath: String? = null,
        val pythonConda: Boolean = false,
        val pythonUv: Boolean = false,
        val pythonPoetry: Boolean = false,
        // 041 phase 3: WebStorm JS / TS stack project markers.
        val webstorm: Boolean = false,
        val webManager: String = "",
        val webLock: String = "",
        val webDeclaredManagerVersion: String = "",
        val webTypeScript: Boolean = false,
        val webTypeScriptVersion: String = "",
        val webBuildVersions: Map<String, String> = emptyMap(),
        val webDeclaredBuildVersions: Map<String, String> = emptyMap(),
        val webConfigs: List<String> = emptyList(),
        val root: String? = null,
    )

    /** Facts parsed from a `pyvenv.cfg` (or null when missing/unreadable). */
    data class PyvenvCfg(val version: String?, val virtualenv: Boolean = false, val uv: Boolean = false)

    /** Facts collected reflectively from the optional Python plugin. */
    data class PythonIdeFacts(
        val pluginAvailable: Boolean = false,
        val projectDetected: Boolean = false,
        val interpreter: String? = null,
        val version: String? = null,
        val environmentType: String? = null,
        val environmentPath: String? = null,
        val failed: Boolean = false,
        val note: String? = null,
    )

    /** Version probes read from [PiIdeEnvState] for the Python stack. */
    data class PythonProbeSnapshot(
        val versions: Map<String, String> = emptyMap(),
        val pending: Set<String> = emptySet(),
    )

    /** Facts collected reflectively from the optional JS / TS plugin (WebStorm). */
    data class WebIdeFacts(
        val pluginAvailable: Boolean = false,
        val projectDetected: Boolean = false,
        val manager: String = "",
        val managerPath: String = "",
        val managerVersion: String = "",
        val nodeInterpreter: String = "",
        val nodeVersion: String = "",
        val viteConfigured: Boolean = false,
        val webpackConfigured: Boolean = false,
        val failed: Boolean = false,
        val note: String? = null,
    )

    /** Version probes read from [PiIdeEnvState] for the WebStorm stack. */
    data class WebProbeSnapshot(
        val versions: Map<String, String> = emptyMap(),
        val pending: Set<String> = emptySet(),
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
        val python: ToolFacts? = null,
        val webstorm: ToolFacts? = null,
    ) {
        fun tools(): List<ToolFacts> = listOfNotNull(maven, gradle, python, webstorm)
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
        PYTHON -> Regex("""(?mi)^\s*Python\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        PIP -> Regex("""(?mi)^\s*pip\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        UV -> Regex("""(?mi)^\s*uv\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        POETRY ->
            Regex("""(?mi)Poetry\s*\(version\s+([0-9][A-Za-z0-9._-]*)\)""").find(output)?.groupValues?.get(1)
                ?: Regex("""(?mi)^\s*Poetry\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        CONDA -> Regex("""(?mi)^\s*conda\s+([0-9][A-Za-z0-9._-]*)""").find(output)?.groupValues?.get(1)
        NPM, PNPM, YARN, BUN, TYPESCRIPT ->
            Regex("""(?m)^\s*(?:v)?([0-9][0-9A-Za-z._-]*)\s*$""")
                .find(output)
                ?.groupValues
                ?.get(1)
                ?: Regex("""(?mi)^\s*(?:Version\s+)?([0-9][0-9A-Za-z._-]*)""")
                    .find(output)
                    ?.groupValues
                    ?.get(1)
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
                "package.json",
                "yarn.lock",
                "package-lock.json",
                "pnpm-lock.yaml",
                "bun.lock",
                "bun.lockb",
                "tsconfig.json",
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
        val python = scanPython(root)
        val web = scanWeb(root)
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
            python = python.python,
            pythonMarkers = python.pythonMarkers,
            pythonVenvPath = python.pythonVenvPath,
            pythonVenvVersion = python.pythonVenvVersion,
            pythonVirtualenv = python.pythonVirtualenv,
            pythonVenvCreatedByUv = python.pythonVenvCreatedByUv,
            pythonCondaPath = python.pythonCondaPath,
            pythonConda = python.pythonConda,
            pythonUv = python.pythonUv,
            pythonPoetry = python.pythonPoetry,
            webstorm = web.webstorm,
            webManager = web.webManager,
            webLock = web.webLock,
            webDeclaredManagerVersion = web.webDeclaredManagerVersion,
            webTypeScript = web.webTypeScript,
            webTypeScriptVersion = web.webTypeScriptVersion,
            webBuildVersions = web.webBuildVersions,
            webDeclaredBuildVersions = web.webDeclaredBuildVersions,
            webConfigs = web.webConfigs,
            root = root.absolutePath,
        )
    }

    /** Reads WebStorm project markers, lockfiles, package.json and node_modules metadata. */
    private fun scanWeb(root: File): ProjectSignals {
        val packageJson = File(root, "package.json").takeIf { it.isFile }
        val packageText = runCatching { packageJson?.readText() }.getOrNull()
        val declaredManager = parsePackageManagerField(packageText)
        val lock = listOf("yarn.lock", "package-lock.json", "pnpm-lock.yaml", "bun.lock", "bun.lockb")
            .firstOrNull { File(root, it).isFile }.orEmpty()
        val lockManager = when (lock) {
            "yarn.lock" -> YARN
            "package-lock.json" -> NPM
            "pnpm-lock.yaml" -> PNPM
            "bun.lock", "bun.lockb" -> BUN
            else -> ""
        }
        val npmrcManager = runCatching {
            File(root, ".npmrc").takeIf { it.isFile }?.readLines()
                ?.map { it.trim() }
                ?.firstOrNull { it.startsWith("package-manager=") }
                ?.substringAfter('=')
                ?.trim()
                ?.substringBefore('@')
                ?.takeIf { it in WEB_MANAGERS }
        }.getOrNull()
        val manager = lockManager.ifBlank {
            (declaredManager?.first.orEmpty()).ifBlank { npmrcManager.orEmpty() }
                .ifBlank { if (packageJson != null) NPM else "" }
        }
        val declaredManagerVersion = declaredManager?.second.orEmpty()

        val tsConfigs = listOf("tsconfig.json", "tsconfig.js.json", "tsconfig.node.json", "tsconfig.app.json")
            .filter { File(root, it).isFile }
        val extraTsConfigs = runCatching {
            root.listFiles()
                ?.filter { it.isFile && Regex("""^tsconfig\.[A-Za-z0-9._-]+\.json$""").matches(it.name) }
                ?.map { it.name }
                .orEmpty()
        }.getOrDefault(emptyList<String>())
        val allTsConfigs = (tsConfigs + extraTsConfigs).distinct().sorted()
        val configs = buildList<String> {
            addAll(allTsConfigs)
            addAll(
                listOf("vite.config.js", "vite.config.mjs", "vite.config.ts", "vite.config.mts", "vite.config.cjs")
                    .filter { File(root, it).isFile },
            )
            addAll(
                listOf("webpack.config.js", "webpack.config.cjs", "webpack.config.mjs", "webpack.config.ts")
                    .filter { File(root, it).isFile },
            )
            addAll(
                listOf("next.config.js", "next.config.mjs", "next.config.ts", "next.config.cjs")
                    .filter { File(root, it).isFile },
            )
        }

        val installedVersions = linkedMapOf<String, String>()
        val declaredVersions = linkedMapOf<String, String>()
        val depsSection = runCatching { parseWebDeps(packageText) }.getOrDefault(emptyMap())
        for (name in listOf(TYPESCRIPT) + WEB_BUILD_TOOLS) {
            val installed = nodeModuleVersion(root, name)
            if (installed != null) installedVersions[name] = installed
            val declared = depsSection[name]
            if (declared != null) declaredVersions[name] = declared
        }
        val webstorm = packageJson != null || lock.isNotEmpty() || configs.isNotEmpty() ||
            installedVersions.isNotEmpty() || declaredVersions.isNotEmpty()
        return ProjectSignals(
            webstorm = webstorm,
            webManager = manager,
            webLock = lock,
            webDeclaredManagerVersion = declaredManagerVersion,
            webTypeScript = allTsConfigs.isNotEmpty() || installedVersions.containsKey(TYPESCRIPT) ||
                declaredVersions.containsKey(TYPESCRIPT),
            webTypeScriptVersion = installedVersions[TYPESCRIPT].orEmpty(),
            webBuildVersions = installedVersions.filterKeys { it != TYPESCRIPT },
            webDeclaredBuildVersions = declaredVersions,
            webConfigs = configs,
        )
    }

    /** Reads the Corepack `packageManager` field: `pnpm@10.4.0` → `("pnpm", "10.4.0")`. */
    internal fun parsePackageManagerField(json: String?): Pair<String, String>? {
        if (json.isNullOrBlank()) return null
        val raw = Regex("""(?m)"packageManager"\s*:\s*"([^"]+)\"""")
            .find(json)
            ?.groupValues
            ?.get(1)
            ?.trim()
            ?: return null
        val at = raw.indexOf('@')
        if (at < 0) return raw.takeIf { it in WEB_MANAGERS }?.let { it to "" }
        val name = raw.substring(0, at).lowercase()
        val version = raw.substring(at + 1)
        return if (name in WEB_MANAGERS) name to version else null
    }

    /** Extracts declared versions from `dependencies` / `devDependencies` (no dependency tree resolution). */
    internal fun parseWebDeps(json: String?): Map<String, String> {
        if (json.isNullOrBlank()) return emptyMap()
        val result = linkedMapOf<String, String>()
        for (section in listOf("dependencies", "devDependencies")) {
            val block = Regex("""(?m)"$section"\s*:\s*\{([^}]*)\}""")
                .find(json)
                ?.groupValues
                ?.get(1)
                ?: continue
            for (name in listOf(TYPESCRIPT) + WEB_BUILD_TOOLS) {
                val version = Regex("""(?m)"$name"\s*:\s*"([^"]+)\"""")
                    .find(block)
                    ?.groupValues
                    ?.get(1)
                    ?.trim()
                if (!version.isNullOrBlank() && !result.containsKey(name)) result[name] = version
            }
        }
        return result
    }

    /** Reads `node_modules/<name>/package.json` version without launching a process. */
    internal fun nodeModuleVersion(root: File, name: String): String? = runCatching {
        val file = File(File(File(root, "node_modules"), name), "package.json")
        if (!file.isFile) return null
        Regex("""(?m)"version"\s*:\s*"([^"]+)\"""")
            .find(file.readText())
            ?.groupValues
            ?.get(1)
            ?.trim()
            ?.takeIf { it.isNotBlank() }
    }.getOrNull()

    private fun scanPython(root: File): ProjectSignals {
        val markers = listOf(
            "pyproject.toml",
            "requirements.txt",
            "requirements-dev.txt",
            "requirements-test.txt",
            "setup.py",
            "setup.cfg",
            "Pipfile",
            "Pipfile.lock",
            "environment.yml",
            "environment.yaml",
            "uv.lock",
            "poetry.lock",
        ).filter { File(root, it).isFile }

        val venvCandidate = listOf(".venv", "venv", "env").firstOrNull { name ->
            val dir = File(root, name)
            dir.isDirectory && (File(dir, "pyvenv.cfg").isFile ||
                File(dir, "Scripts/python.exe").isFile ||
                File(dir, "bin/python").isFile)
        }
        val venvDir = venvCandidate?.let { File(root, it) }
        val venvCfg = swap(venvDir?.let { File(it, "pyvenv.cfg") })
        val condaCandidate = listOf(".conda", "conda").firstOrNull { name ->
            File(root, "$name/conda-meta").isDirectory
        }
        val condaAtRoot = File(root, "conda-meta").isDirectory
        val condaPath = when {
            condaCandidate != null -> condaCandidate
            condaAtRoot -> "."
            else -> null
        }
        val pyproject = runCatching {
            File(root, "pyproject.toml").takeIf { it.isFile }?.readText()
        }.getOrNull()
        val uv = "uv.lock" in markers || pyproject?.contains("[tool.uv]") == true
        val poetry = "poetry.lock" in markers || pyproject?.contains("[tool.poetry]") == true
        val condaMarker = markers.any { it == "environment.yml" || it == "environment.yaml" } || condaPath != null
        val python = markers.isNotEmpty() || venvCandidate != null || condaPath != null || uv || poetry

        return ProjectSignals(
            python = python,
            pythonMarkers = markers,
            pythonVenvPath = venvCandidate,
            pythonVenvVersion = venvCfg?.version,
            pythonVirtualenv = venvCfg?.virtualenv == true,
            pythonVenvCreatedByUv = venvCfg?.uv == true,
            pythonCondaPath = condaPath,
            pythonConda = condaMarker,
            pythonUv = uv,
            pythonPoetry = poetry,
        )
    }

    private fun swap(file: File?): PyvenvCfg? {
        if (file == null || !file.isFile) return null
        return runCatching { parsePyvenvCfg(file.readText()) }.getOrNull()
    }

    /** Parses a `pyvenv.cfg`: version (or version_info) and creator markers. */
    fun parsePyvenvCfg(text: String?): PyvenvCfg {
        if (text.isNullOrBlank()) return PyvenvCfg(null)
        val properties = text.lineSequence()
            .map { it.trim() }
            .filter { it.isNotEmpty() && !it.startsWith("#") }
            .mapNotNull { line ->
                val idx = line.indexOf('=')
                if (idx <= 0) null else line.substring(0, idx).trim().lowercase() to line.substring(idx + 1).trim()
            }
            .toMap()
        val version = properties["version"]
            ?: properties["version_info"]?.let { Regex("""^([0-9]+(?:\.[0-9]+)*)""").find(it)?.groupValues?.get(1) }
        return PyvenvCfg(
            version = version?.takeIf { it.isNotBlank() },
            virtualenv = properties.containsKey("virtualenv"),
            uv = properties.containsKey("uv"),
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

    /**
     * Resolves the Python build environment into the same [ToolFacts] shape as
     * Maven / Gradle, so the snapshot tier, diagnostics JSON and frontend row
     * stay generic. Python-specific meaning of the reused fields:
     *  - [ToolFacts.home] / [ToolFacts.homeSource]: interpreter executable;
     *  - [ToolFacts.wrapper] / [ToolFacts.wrapperPath]: virtual environment flag / manager;
     *  - [ToolFacts.gradleUserHome]: environment path (venv or conda prefix);
     *  - [ToolFacts.jdk] / [ToolFacts.jdkHome]: environment manager name / executable;
     *  - [ToolFacts.localRepo]: probed tool versions (`pip`, `uv`, `poetry`, `conda`).
     */
    fun combinePython(
        signals: ProjectSignals,
        ide: PythonIdeFacts?,
        env: Map<String, String>,
        probes: PythonProbeSnapshot,
        homeDir: String,
        isWindows: Boolean = OsProcess.isWindows,
    ): ToolFacts? {
        val ideInterpreter = ide?.interpreter?.takeIf { it.isNotBlank() }
        val ideDetected = ide?.projectDetected == true || ideInterpreter != null
        if (!signals.python && !ideDetected) return null

        val virtualEnv = env["VIRTUAL_ENV"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() }
        val condaPrefix = env["CONDA_PREFIX"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() }
        val uvProjectEnv = env["UV_PROJECT_ENVIRONMENT"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() }
        val projectVenv = signals.pythonVenvPath?.takeIf { it.isNotBlank() }
        val projectVenvDir = projectVenv?.let { venvRootFrom(signals, it) }
        val condaDir = signals.pythonCondaPath?.takeIf { it.isNotBlank() }?.let { condaRoot(signals, it) }

        data class Chosen(
            val interpreter: String?,
            val homeSource: String,
            val envKind: String,
            val envPath: String,
            val envPathSource: String,
            val detectedVenv: Boolean,
        )

        val chosen: Chosen = when {
            ideInterpreter != null ->
                Chosen(
                    interpreter = ideInterpreter,
                    homeSource = "IDE Python interpreter",
                    envKind = ide?.environmentType?.takeIf { it.isNotBlank() }
                        ?: inferEnvironmentKind(
                            interpreter = ideInterpreter,
                            virtualEnv = virtualEnv,
                            condaPrefix = condaPrefix,
                            projectVenv = projectVenvDir?.path,
                            signals = signals,
                            uvProjectEnv = uvProjectEnv,
                            isWindows = isWindows,
                        ),
                    envPath = ide?.environmentPath?.takeIf { it.isNotBlank() }
                        ?: inferEnvironmentPath(
                            interpreter = ideInterpreter,
                            virtualEnv = virtualEnv,
                            condaPrefix = condaPrefix,
                            projectVenv = projectVenvDir?.path,
                            isWindows = isWindows,
                        ),
                    envPathSource = "IDE Python interpreter",
                    detectedVenv = true,
                )
            virtualEnv != null -> {
                val kind = envKindForPath(virtualEnv, signals, uvProjectEnv)
                Chosen(
                    interpreter = pythonExecutableIn(virtualEnv, isWindows),
                    homeSource = "VIRTUAL_ENV",
                    envKind = kind,
                    envPath = virtualEnv,
                    envPathSource = "VIRTUAL_ENV",
                    detectedVenv = true,
                )
            }
            condaPrefix != null ->
                Chosen(
                    interpreter = pythonExecutableIn(condaPrefix, isWindows),
                    homeSource = "CONDA_PREFIX",
                    envKind = "conda",
                    envPath = condaPrefix,
                    envPathSource = "CONDA_PREFIX",
                    detectedVenv = true,
                )
            condaDir != null ->
                Chosen(
                    interpreter = pythonExecutableIn(condaDir.path, isWindows),
                    homeSource = when {
                        signals.pythonCondaPath == "." -> "project conda environment"
                        else -> "project ${signals.pythonCondaPath} environment"
                    },
                    envKind = "conda",
                    envPath = condaDir.path,
                    envPathSource = "project conda environment",
                    detectedVenv = true,
                )
            projectVenvDir != null ->
                Chosen(
                    interpreter = pythonExecutableIn(projectVenvDir.path, isWindows),
                    homeSource = "project ${signals.pythonVenvPath}",
                    envKind = envKindForPath(projectVenvDir.path, signals, uvProjectEnv),
                    envPath = projectVenvDir.path,
                    envPathSource = "project ${signals.pythonVenvPath}",
                    detectedVenv = true,
                )
            signals.pythonConda ->
                Chosen(
                    interpreter = pathPython(env, homeDir, isWindows),
                    homeSource = "PATH",
                    envKind = "conda",
                    envPath = "",
                    envPathSource = "environment.yml",
                    detectedVenv = false,
                )
            else ->
                Chosen(
                    interpreter = pathPython(env, homeDir, isWindows),
                    homeSource = "PATH",
                    envKind = if (signals.pythonUv) "uv" else if (signals.pythonPoetry) "poetry" else "system",
                    envPath = "",
                    envPathSource = "",
                    detectedVenv = false,
                )
        }

        val interpreter = chosen.interpreter

        // Manager priority: explicit project ecosystem marker wins over the
        // generic venv label; the environment path can also reveal uv/poetry.
        val environmentManager = firstNonBlank(
            if (uvProjectEnv != null) "uv" else null,
            if (signals.pythonUv || signals.pythonVenvCreatedByUv) "uv" else null,
            if (signals.pythonPoetry) "poetry" else null,
            if (signals.pythonConda || chosen.envKind == "conda") "conda" else null,
            chosen.envKind.takeIf { it == "uv" || it == "poetry" || it == "conda" },
            if (chosen.detectedVenv) (if (signals.pythonVirtualenv) "virtualenv" else "venv") else null,
            if (chosen.envKind == "system") "system" else null,
        ).orEmpty()

        val managerExecutable = resolveManagerExecutable(
            manager = environmentManager,
            env = env,
            homeDir = homeDir,
            interpreter = interpreter,
            isWindows = isWindows,
        )
        val toolExecutables = linkedMapOf(
            PIP to pipExecutable(interpreter, chosen.envPath, env, isWindows),
            UV to resolveToolExecutable(UV, env, homeDir, isWindows),
            POETRY to resolveToolExecutable(POETRY, env, homeDir, isWindows),
            CONDA to resolveToolExecutable(CONDA, env, homeDir, isWindows),
        )

        val pythonVersion = firstNonBlank(
            ide?.version,
            signals.pythonVenvVersion,
            versionFromPythonPath(interpreter),
            probes.versions[PYTHON],
        )
        val versionSource = when {
            ide?.version?.isNotBlank() == true -> "IDE Python interpreter"
            signals.pythonVenvVersion?.isNotBlank() == true -> "pyvenv.cfg"
            versionFromPythonPath(interpreter) != null -> "interpreter path"
            probes.versions[PYTHON]?.isNotBlank() == true -> "python --version"
            else -> ""
        }

        val toolSummary = listOf(PIP, UV, POETRY, CONDA).mapNotNull { id ->
            val version = probes.versions[id]?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            "$id $version"
        }.joinToString(" · ")
        val toolsSource = when {
            toolSummary.isBlank() -> ""
            probes.versions[PYTHON]?.isNotBlank() == true -> "python --version / probes"
            else -> "probed"
        }

        val managerDisplay = buildString {
            append(environmentManager)
            val managerVersion = probes.versions[environmentManager]
            if (managerVersion?.isNotBlank() == true && environmentManager != PYTHON) {
                append(" ")
                append(managerVersion)
            }
        }

        val probingTools = linkedSetOf(PYTHON, PIP, UV, POETRY, CONDA).filter { id ->
            id in probes.pending && when (id) {
                PYTHON -> versionSource.isBlank()
                else -> probes.versions[id].isNullOrBlank()
            }
        }
        val probing = probingTools.isNotEmpty()

        val pluginAvailable = ide?.pluginAvailable == true
        val failed = ide?.failed == true
        val degraded = !pluginAvailable || failed || !ideDetected || !chosen.detectedVenv
        val note = buildPythonNote(
            pluginAvailable = pluginAvailable,
            failed = failed,
            projectDetected = ideDetected,
            hasEnvironment = chosen.detectedVenv,
            extra = ide?.note,
        )
        val modelSource = if (ideDetected) "IDE Python model" else "project files"

        return ToolFacts(
            id = PYTHON,
            name = "Python",
            detected = true,
            wrapper = chosen.detectedVenv,
            wrapperPath = environmentManager.ifBlank { chosen.envKind },
            wrapperVersion = "",
            home = interpreter.orEmpty(),
            homeSource = chosen.homeSource,
            version = pythonVersion.orEmpty(),
            versionSource = versionSource,
            jdk = managerDisplay,
            jdkHome = managerExecutable.orEmpty(),
            jdkSource = if (managerExecutable != null) "resolved executable" else "",
            localRepo = toolSummary,
            localRepoSource = toolsSource,
            gradleUserHome = chosen.envPath,
            gradleUserHomeSource = chosen.envPathSource,
            modelSource = modelSource,
            markers = signals.pythonMarkers,
            degraded = degraded,
            note = note,
            probing = probing,
        )
    }

    private fun firstNonBlank(vararg values: String?): String? =
        values.firstOrNull { !it.isNullOrBlank() }?.takeIf { it.isNotBlank() }

    /**
     * Resolves the WebStorm stack into the same [ToolFacts] shape as Maven /
     * Gradle / Python:
     *  - [ToolFacts.home] / [ToolFacts.homeSource]: package manager executable;
     *  - [ToolFacts.version] / [ToolFacts.versionSource]: package manager version;
     *  - [ToolFacts.wrapper] / [ToolFacts.wrapperPath] / [ToolFacts.wrapperVersion]:
     *    lockfile detected / package manager name / lockfile or declared version;
     *  - [ToolFacts.jdk] / [ToolFacts.jdkHome]: TypeScript version summary / `tsc`;
     *  - [ToolFacts.localRepo]: Vite / Webpack / Next.js versions;
     *  - [ToolFacts.gradleUserHome]: project config files.
     */
    fun combineWebstorm(
        signals: ProjectSignals,
        ide: WebIdeFacts?,
        env: Map<String, String>,
        probes: WebProbeSnapshot,
        homeDir: String,
        isWindows: Boolean = OsProcess.isWindows,
    ): ToolFacts? {
        val ideManagerRaw = ide?.manager?.trim().orEmpty()
        val ideManager = when {
            ideManagerRaw in WEB_MANAGERS -> ideManagerRaw
            ideManagerRaw.isEmpty() -> ""
            else -> WEB_MANAGERS.firstOrNull { ideManagerRaw.contains(it, ignoreCase = true) }.orEmpty()
        }
        val manager = ideManager.ifBlank {
            signals.webManager.ifBlank { NPM }
        }
        val ideDetected = ide?.projectDetected == true ||
            ideManager.isNotEmpty() ||
            ide?.managerPath?.isNotBlank() == true ||
            ide?.viteConfigured == true ||
            ide?.webpackConfigured == true
        if (!signals.webstorm && !ideDetected) return null

        val executable = webManagerExecutable(
            manager = manager,
            idePath = ide?.managerPath,
            env = env,
            homeDir = homeDir,
            isWindows = isWindows,
            root = signals.root,
        )
        val homeSource = when {
            ide?.managerPath?.isNotBlank() == true && ideManager.isNotEmpty() -> "IDE JS/TS model"
            signals.webLock.isNotBlank() -> "project lockfile"
            signals.webDeclaredManagerVersion.isNotBlank() -> "packageManager field"
            else -> "PATH"
        }
        val probedManagerVersion = probes.versions[manager]?.takeIf { it.isNotBlank() }
        val ideVersion = if (ideManager.isNotEmpty()) ide?.managerVersion?.takeIf { it.isNotBlank() } else null
        val managerVersion = ideVersion ?: probedManagerVersion
        val versionSource = when {
            ideVersion != null -> "IDE JS/TS model"
            probedManagerVersion != null -> "$manager --version"
            else -> ""
        }
        val probing = manager in probes.pending && managerVersion == null

        val tsVersion = firstNonBlank(
            signals.webTypeScriptVersion,
            probes.versions[TYPESCRIPT],
        )
        val tsSource = when {
            signals.webTypeScriptVersion.isNotBlank() -> "node_modules/typescript/package.json"
            probes.versions[TYPESCRIPT]?.isNotBlank() == true -> "tsc --version"
            else -> ""
        }
        val tscExecutable = webToolExecutable(TYPESCRIPT, env, homeDir, isWindows, signals.root)
            ?: signals.root?.let { File(File(File(File(it), "node_modules"), ".bin"), "tsc") }
                ?.takeIf { it.isFile }
                ?.absolutePath
        val declaredTsVersion = signals.webDeclaredBuildVersions[TYPESCRIPT]
        val effectiveTsVersion = tsVersion
            ?: declaredTsVersion?.takeIf { it.matches(Regex("""^[\^~]?[0-9][0-9A-Za-z._-]*$""")) }
        val tsDisplay = if (signals.webTypeScript || effectiveTsVersion != null || tscExecutable != null) {
            buildString {
                append(TYPESCRIPT)
                if (effectiveTsVersion != null) {
                    append(" ").append(effectiveTsVersion)
                    if (tsVersion == null) append(" (declared)")
                }
            }
        } else {
            ""
        }

        val buildSummary = WEB_BUILD_TOOLS.mapNotNull { tool ->
            val installed = signals.webBuildVersions[tool]
            val declared = signals.webDeclaredBuildVersions[tool]
            val version = installed ?: declared ?: return@mapNotNull null
            val suffix = if (installed == null) " (declared)" else ""
            "$tool $version$suffix"
        }.joinToString(" · ")
        val buildSource = when {
            signals.webBuildVersions.isNotEmpty() -> "node_modules"
            signals.webDeclaredBuildVersions.isNotEmpty() -> "package.json"
            else -> ""
        }

        val wrapperVersion = signals.webLock.ifBlank { signals.webDeclaredManagerVersion }
        val pluginAvailable = ide?.pluginAvailable == true
        val failed = ide?.failed == true
        val degraded = !pluginAvailable || failed || !ideDetected
        val note = buildWebNote(
            pluginAvailable = pluginAvailable,
            failed = failed,
            projectDetected = ideDetected,
            extra = ide?.note,
        )
        val modelSource = if (ideDetected) "IDE JS/TS model" else "project files"

        return ToolFacts(
            id = WEBSTORM,
            name = "WebStorm",
            detected = true,
            wrapper = signals.webLock.isNotBlank() || signals.webDeclaredManagerVersion.isNotBlank(),
            wrapperPath = manager,
            wrapperVersion = wrapperVersion,
            home = executable.orEmpty(),
            homeSource = homeSource,
            version = managerVersion.orEmpty(),
            versionSource = versionSource,
            jdk = tsDisplay,
            jdkHome = tscExecutable.orEmpty(),
            jdkSource = tsSource,
            localRepo = buildSummary,
            localRepoSource = buildSource,
            gradleUserHome = signals.webConfigs.joinToString(", "),
            gradleUserHomeSource = "project configs",
            modelSource = modelSource,
            markers = signals.markers,
            degraded = degraded,
            note = note,
            probing = probing,
        )
    }

    private fun webManagerExecutable(
        manager: String,
        idePath: String?,
        env: Map<String, String>,
        homeDir: String,
        isWindows: Boolean,
        root: String? = null,
    ): String? {
        val fromIde = idePath?.takeIf { it.isNotBlank() && (File(it).isFile || File(it).name == manager) }
        if (fromIde != null) return fromIde
        return webToolExecutable(manager, env, homeDir, isWindows, root)
    }

    internal fun webToolExecutable(
        toolId: String,
        env: Map<String, String>,
        homeDir: String,
        isWindows: Boolean,
        root: String? = null,
    ): String? {
        val binNames = if (isWindows) {
            listOf("$toolId.cmd", "$toolId.exe", "$toolId.bat", toolId)
        } else {
            listOf(toolId)
        }
        if (!root.isNullOrBlank()) {
            val localBin = File(File(File(root), "node_modules"), ".bin")
            for (name in binNames) {
                val file = File(localBin, name)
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
        if (homeDir.isNotBlank()) {
            val extraDirs = when (toolId) {
                BUN -> listOf(File(homeDir, ".bun/bin"), File(homeDir, ".local/bin"))
                PNPM -> listOf(File(homeDir, ".local/share/pnpm"), File(homeDir, ".local/bin"))
                YARN -> listOf(File(homeDir, ".yarn/bin"), File(homeDir, ".local/bin"))
                else -> listOf(File(homeDir, ".npm-global/bin"), File(homeDir, ".local/bin"))
            }
            for (dir in extraDirs) {
                for (name in binNames) {
                    val file = File(dir, name)
                    if (file.isFile) return file.absolutePath
                }
            }
        }
        return null
    }

    private fun buildWebNote(
        pluginAvailable: Boolean,
        failed: Boolean,
        projectDetected: Boolean,
        extra: String?,
    ): String {
        val generated = when {
            !pluginAvailable -> "JS/TS plugin unavailable — facts from project files and environment only"
            failed -> "JS/TS IDE model read failed — facts from project files and environment only"
            !projectDetected -> "JS/TS project not configured in the IDE — facts from project files and environment only"
            else -> ""
        }
        return listOfNotNull(extra?.takeIf { it.isNotBlank() }, generated.takeIf { it.isNotBlank() })
            .joinToString("; ")
    }

    private fun venvRootFrom(signals: ProjectSignals, relative: String): File? {
        if (relative.isBlank()) return null
        val file = File(relative)
        if (file.isAbsolute) return file
        val root = signals.root?.takeIf { it.isNotBlank() }?.let(::File) ?: return null
        return File(root, relative)
    }

    private fun condaRoot(signals: ProjectSignals, relative: String): File? {
        if (relative.isBlank()) return null
        val file = File(relative)
        if (file.isAbsolute) return file
        val root = signals.root?.takeIf { it.isNotBlank() }?.let(::File) ?: return null
        return File(root, relative)
    }

    private fun pythonExecutableIn(envPath: String, isWindows: Boolean): String? {
        val dir = File(envPath)
        val candidates = if (isWindows) {
            listOf("Scripts/python.exe", "python.exe", "Scripts/python", "bin/python")
        } else {
            listOf("bin/python", "bin/python3", "python", "python3")
        }
        return candidates.asSequence()
            .map { File(dir, it) }
            .firstOrNull { it.isFile }
            ?.absolutePath
    }

    private fun pathPython(env: Map<String, String>, homeDir: String, isWindows: Boolean): String? {
        val pathDirs = env["PATH"]
            ?.split(File.pathSeparator)
            ?.map { it.trim().trim('"') }
            ?.filter { it.isNotEmpty() }
            .orEmpty()
        val names = if (isWindows) listOf("python.exe", "python.cmd", "python") else listOf("python3", "python")
        val versioned = Regex("""^python[0-9]+(?:\.[0-9]+)*(?:\.exe|\.cmd)?$""", RegexOption.IGNORE_CASE)
        for (dir in pathDirs) {
            if (isWindows && homeDir.isNotBlank() && samePath(dir, File(homeDir, "WindowsApps").path)) continue
            for (name in names) {
                val file = File(dir, name)
                if (file.isFile) return file.absolutePath
            }
            val versionedFile = runCatching {
                File(dir).listFiles()?.firstOrNull { it.isFile && versioned.matches(it.name) }
            }.getOrNull()
            if (versionedFile != null) return versionedFile.absolutePath
        }
        return null
    }

    /** Extracts `3.12` / `3.10.4` from `python3.12`, `python3.12.exe`, `python-3.12`, etc. */
    internal fun versionFromPythonPath(interpreter: String?): String? {
        val name = interpreter?.let { File(it).name }?.takeIf { it.isNotBlank() } ?: return null
        return Regex("""^python[-_]?([0-9]+(?:\.[0-9]+)*)""", RegexOption.IGNORE_CASE)
            .find(name)
            ?.groupValues
            ?.get(1)
            ?.takeIf { it.isNotBlank() }
    }

    private fun envKindForPath(path: String, signals: ProjectSignals, uvProjectEnv: String?): String {
        val normalized = path.replace('\\', '/').lowercase()
        return when {
            uvProjectEnv != null && samePath(path, uvProjectEnv) -> "uv"
            normalized.contains("/.cache/uv") || normalized.contains("/uv/") -> "uv"
            normalized.contains("pypoetry") -> "poetry"
            signals.pythonVenvCreatedByUv -> "uv"
            signals.pythonPoetry -> "poetry"
            signals.pythonVirtualenv || normalized.endsWith("/virtualenv") -> "virtualenv"
            else -> "venv"
        }
    }

    private fun inferEnvironmentKind(
        interpreter: String,
        virtualEnv: String?,
        condaPrefix: String?,
        projectVenv: String?,
        signals: ProjectSignals,
        uvProjectEnv: String?,
        isWindows: Boolean,
    ): String {
        val path = interpreter.replace('\\', '/').lowercase()
        return when {
            condaPrefix != null && samePath(condaPrefix, environmentRootFor(interpreter, isWindows)) -> "conda"
            path.contains("/conda") || path.contains("/anaconda") || path.contains("/miniconda") || path.contains("/mambaforge") -> "conda"
            virtualEnv != null && samePath(virtualEnv, environmentRootFor(interpreter, isWindows)) -> envKindForPath(virtualEnv, signals, uvProjectEnv)
            projectVenv != null && samePath(projectVenv, environmentRootFor(interpreter, isWindows)) -> envKindForPath(projectVenv, signals, uvProjectEnv)
            path.contains("pypoetry") -> "poetry"
            path.contains("/.cache/uv") -> "uv"
            path.contains("/.venv") || path.contains("/venv") || path.contains("/virtualenv") -> "venv"
            signals.pythonConda -> "conda"
            else -> if (signals.pythonUv) "uv" else if (signals.pythonPoetry) "poetry" else "system"
        }
    }

    private fun inferEnvironmentPath(
        interpreter: String,
        virtualEnv: String?,
        condaPrefix: String?,
        projectVenv: String?,
        isWindows: Boolean,
    ): String {
        val root = environmentRootFor(interpreter, isWindows)
        return when {
            root != null && virtualEnv != null && samePath(root, virtualEnv) -> virtualEnv
            root != null && condaPrefix != null && samePath(root, condaPrefix) -> condaPrefix
            root != null && projectVenv != null && samePath(root, projectVenv) -> projectVenv
            root != null -> root
            else -> virtualEnv ?: condaPrefix ?: projectVenv.orEmpty()
        }
    }

    private fun environmentRootFor(interpreter: String, isWindows: Boolean): String? {
        val file = File(interpreter)
        val parent = file.parentFile ?: return null
        return if (isWindows) {
            when (parent.name.lowercase()) {
                "scripts" -> parent.parentFile?.path
                else -> parent.path
            }
        } else {
            when (parent.name) {
                "bin" -> parent.parentFile?.path
                else -> parent.path
            }
        }
    }

    private fun pipExecutable(
        interpreter: String?,
        envPath: String,
        env: Map<String, String>,
        isWindows: Boolean,
    ): String? {
        val roots = listOfNotNull(
            envPath.takeIf { it.isNotBlank() },
            interpreter?.let { environmentRootFor(it, isWindows) },
        ).distinct()
        val names = if (isWindows) {
            listOf("Scripts/pip.exe", "Scripts/pip3.exe", "pip.exe", "pip3.exe", "Scripts/pip.cmd", "Scripts/pip")
        } else {
            listOf("bin/pip", "bin/pip3", "pip", "pip3")
        }
        for (root in roots) {
            for (name in names) {
                val file = File(root, name)
                if (file.isFile) return file.absolutePath
            }
        }
        return resolveToolExecutable(PIP, env, "", isWindows)
    }

    private fun resolveManagerExecutable(
        manager: String,
        env: Map<String, String>,
        homeDir: String,
        interpreter: String?,
        isWindows: Boolean,
    ): String? = when (manager) {
        UV -> resolveToolExecutable(UV, env, homeDir, isWindows)
        POETRY -> resolveToolExecutable(POETRY, env, homeDir, isWindows)
        CONDA -> resolveToolExecutable(CONDA, env, homeDir, isWindows)
        PIP, "venv", "virtualenv", "system" ->
            pipExecutable(interpreter, "", env, isWindows)
                ?.takeIf { manager == PIP }
                ?: interpreter
        else -> interpreter
    }

    internal fun resolveToolExecutable(
        toolId: String,
        env: Map<String, String>,
        homeDir: String,
        isWindows: Boolean,
    ): String? = when (toolId) {
        UV -> probeExecutable(UV, null, env, isWindows, homeDir)
        POETRY -> probeExecutable(POETRY, null, env, isWindows, homeDir)
        CONDA -> {
            env["CONDA_EXE"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() && File(it).isFile }
                ?: probeExecutable(CONDA, env["CONDA_PREFIX"], env, isWindows, homeDir)
        }
        else -> probeExecutable(toolId, null, env, isWindows, homeDir)
    }

    private fun buildPythonNote(
        pluginAvailable: Boolean,
        failed: Boolean,
        projectDetected: Boolean,
        hasEnvironment: Boolean,
        extra: String?,
    ): String {
        val generated = when {
            !pluginAvailable -> "Python plugin unavailable — facts from project files and environment only"
            failed -> "Python IDE model read failed — facts from project files and environment only"
            !projectDetected -> "Python interpreter not configured in the IDE — facts from project files and environment only"
            !hasEnvironment -> "No project virtual environment detected — using the interpreter on PATH"
            else -> ""
        }
        return listOfNotNull(extra?.takeIf { it.isNotBlank() }, generated.takeIf { it.isNotBlank() })
            .joinToString("; ")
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
            when (facts.id) {
                PYTHON -> pythonTier(facts)
                WEBSTORM -> webstormTier(facts)
                else -> toolTier(facts)
            }
        }

    private fun toolTier(facts: ToolFacts): PiEnvSnapshot.Tier {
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
        return PiEnvSnapshot.Tier(facts.id, "${facts.name} build environment", lines)
    }

    private fun pythonTier(facts: ToolFacts): PiEnvSnapshot.Tier {
        val lines = buildList {
            add("Project files: ${facts.markers.joinToString(", ").ifBlank { "none" }}")
            val envKind = facts.wrapperPath.ifBlank { if (facts.wrapper) "venv" else "system" }
            add("Python environment: $envKind${if (facts.wrapper) "" else " (no virtual environment)"}")
            if (facts.gradleUserHome.isNotBlank()) {
                add("Python environment path: ${facts.gradleUserHome}${from(facts.gradleUserHomeSource)}")
            }
            if (facts.home.isNotBlank()) {
                add("Python interpreter: ${facts.home}${from(facts.homeSource)}")
            } else {
                add("Python interpreter: unknown")
            }
            if (facts.version.isNotBlank()) {
                add("Python version: ${facts.version}${from(facts.versionSource)}")
            } else {
                add("Python version: unknown")
            }
            val manager = facts.jdk.ifBlank { envKind }
            val managerAt = facts.jdkHome.takeIf { it.isNotBlank() }?.let { " at $it" } ?: ""
            add("Python environment manager: $manager$managerAt")
            add(
                "Python tools: " +
                    facts.localRepo.ifBlank { "none detected" } +
                    from(facts.localRepoSource),
            )
            val model = when {
                facts.modelSource.startsWith("IDE") -> "detected"
                else -> "not imported in the IDE"
            }
            add("Python project model: $model${from(facts.modelSource)}")
            if (facts.note.isNotBlank()) add("Note: ${facts.note}")
        }
        return PiEnvSnapshot.Tier(facts.id, "Python build environment", lines)
    }

    private fun webstormTier(facts: ToolFacts): PiEnvSnapshot.Tier {
        val lines = buildList {
            add("Project files: ${facts.markers.joinToString(", ").ifBlank { "none" }}")
            add(
                "WebStorm package manager: ${facts.wrapperPath.ifBlank { NPM }}" +
                    (facts.wrapperVersion.takeIf { it.isNotBlank() }?.let { " (lockfile $it)" } ?: ""),
            )
            if (facts.home.isNotBlank()) {
                add("WebStorm package manager executable: ${facts.home}${from(facts.homeSource)}")
            }
            if (facts.version.isNotBlank()) {
                add("WebStorm version: ${facts.version}${from(facts.versionSource)}")
            } else {
                add("WebStorm version: unknown")
            }
            add("TypeScript: ${facts.jdk.ifBlank { "not detected" }}${from(facts.jdkSource)}")
            if (facts.jdkHome.isNotBlank()) add("TypeScript compiler: ${facts.jdkHome}")
            add("WebStorm build tools: ${facts.localRepo.ifBlank { "none detected" }}${from(facts.localRepoSource)}")
            add(
                "WebStorm config files: ${facts.gradleUserHome.ifBlank { "none" }}" +
                    from(facts.gradleUserHomeSource),
            )
            val model = when {
                facts.modelSource.startsWith("IDE") -> "detected"
                else -> "not imported in the IDE"
            }
            add("WebStorm project model: $model${from(facts.modelSource)}")
            if (facts.note.isNotBlank()) add("Note: ${facts.note}")
        }
        return PiEnvSnapshot.Tier(facts.id, "WebStorm build environment", lines)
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
        put("localRepoSource", facts.localRepoSource)
        put("gradleUserHome", facts.gradleUserHome)
        put("gradleUserHomeSource", facts.gradleUserHomeSource)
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

    private fun zeroArg(target: Any?, name: String, arg: Any?): Any? {
        if (target == null) return null
        return runCatching {
            val method = target.javaClass.methods.firstOrNull { it.name == name && it.parameterCount == 1 }
                ?: return@runCatching null
            runCatching { method.isAccessible = true }
            method.invoke(target, arg)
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

    internal fun readPythonIde(project: Project, basePath: String?): PythonIdeFacts {
        val pluginAvailable = runCatching {
            listOf(
                "com.jetbrains.python.sdk.PythonSdkType",
                "com.jetbrains.python.sdk.PythonSdkUtil",
                "com.jetbrains.python.sdk.legacy.PythonSdkUtil",
            ).any { name -> runCatching { Class.forName(name) }.isSuccess }
        }.getOrDefault(false)
        if (!pluginAvailable) return PythonIdeFacts(pluginAvailable = false)
        return runCatching {
            ReadAction.compute<PythonIdeFacts, Exception> {
                val interpreter = findPythonInterpreter(project, basePath)
                if (interpreter == null) {
                    PythonIdeFacts(pluginAvailable = true, projectDetected = false)
                } else {
                    val home = runCatching { interpreter.homePath?.takeIf { it.isNotBlank() } }.getOrNull()
                    val version = runCatching { interpreter.versionString?.takeIf { it.isNotBlank() } }.getOrNull()
                    val envPath = home?.let { environmentRootFor(it, OsProcess.isWindows) }
                    val envType = home?.let {
                        inferEnvironmentKind(
                            interpreter = it,
                            virtualEnv = null,
                            condaPrefix = null,
                            projectVenv = null,
                            signals = ProjectSignals(),
                            uvProjectEnv = null,
                            isWindows = OsProcess.isWindows,
                        )
                    }
                    PythonIdeFacts(
                        pluginAvailable = true,
                        projectDetected = true,
                        interpreter = home,
                        version = version,
                        environmentType = envType,
                        environmentPath = envPath,
                    )
                }
            }
        }.getOrElse {
            LOG.warn("python IDE model read failed (degrading): ${it.message}")
            PythonIdeFacts(pluginAvailable = true, failed = true)
        }
    }

    /** Reads the optional JS / TS plugin model without a static dependency. */
    internal fun readWebIde(project: Project, basePath: String?): WebIdeFacts {
        val pluginAvailable = runCatching {
            listOf(
                "com.intellij.javascript.nodejs.npm.NpmManager",
                "com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager",
            ).any { name -> runCatching { Class.forName(name) }.isSuccess }
        }.getOrDefault(false)
        if (!pluginAvailable) return WebIdeFacts(pluginAvailable = false)
        return runCatching {
            ReadAction.compute<WebIdeFacts, Exception> {
                val npmManager = runCatching {
                    invokeStatic("com.intellij.javascript.nodejs.npm.NpmManager", "getInstance", project)
                }.getOrNull()
                val interpreterManager = runCatching {
                    invokeStatic(
                        "com.intellij.javascript.nodejs.interpreter.NodeJsInterpreterManager",
                        "getInstance",
                        project,
                    )
                }.getOrNull()
                val interpreter = zeroArg(interpreterManager, "getInterpreter")
                val cachedNodeVersion = runCatching {
                    zeroArg(zeroArg(interpreter, "getCachedVersion"), "get")?.toString()?.takeIf { it.isNotBlank() }
                }.getOrNull()
                val managerRef = zeroArg(npmManager, "getPackageRef")
                val refName = zeroArgString(managerRef, "getReferenceName")
                val constPackage = zeroArg(managerRef, "getConstantPackage")
                val packagePath = zeroArgString(constPackage, "getSystemDependentPath")
                val packageName = zeroArgString(constPackage, "getName")
                val packageVersion = runCatching {
                    (zeroArg(constPackage, "getVersion") ?: zeroArg(constPackage, "getVersion", project))
                        ?.toString()
                        ?.takeIf { it.isNotBlank() }
                }.getOrNull()
                val detectedManager = firstNonBlank(refName, packageName).orEmpty()
                val viteConfigured = runCatching {
                    zeroArg(
                        invokeStatic("com.intellij.vite.ViteConfigManager", "getInstance", project),
                        "getConfiguration",
                    ) != null
                }.getOrDefault(false)
                val webpackConfigured = runCatching {
                    zeroArg(
                        invokeStatic("com.intellij.webpack.WebpackConfigManager", "getInstance", project),
                        "getConfiguration",
                    ) != null
                }.getOrDefault(false)
                WebIdeFacts(
                    pluginAvailable = true,
                    projectDetected = detectedManager.isNotEmpty() ||
                        interpreter != null || viteConfigured || webpackConfigured,
                    manager = detectedManager,
                    managerPath = packagePath.orEmpty(),
                    managerVersion = packageVersion.orEmpty(),
                    nodeInterpreter = zeroArgString(interpreter, "getInterpreterSystemDependentPath")
                        ?: zeroArgString(interpreter, "getPresentableName").orEmpty(),
                    nodeVersion = cachedNodeVersion.orEmpty(),
                    viteConfigured = viteConfigured,
                    webpackConfigured = webpackConfigured,
                )
            }
        }.getOrElse {
            LOG.warn("webstorm IDE model read failed (degrading): ${it.message}")
            WebIdeFacts(pluginAvailable = true, failed = true)
        }
    }

    /**
     * Finds the configured Python SDK without static plugin dependencies:
     * project SDK first, then module SDKs (the Python plugin often attaches
     * the interpreter to modules instead of the project root).
     */
    private fun findPythonInterpreter(project: Project, basePath: String?): com.intellij.openapi.projectRoots.Sdk? {
        fun isPythonSdk(sdk: com.intellij.openapi.projectRoots.Sdk?): Boolean {
            if (sdk == null) return false
            val type = runCatching { sdk.sdkType }.getOrNull() ?: return false
            val name = zeroArgString(type, "getName").orEmpty()
            val id = zeroArgString(type, "getId").orEmpty()
            return name.contains("Python", ignoreCase = true) ||
                id.contains("Python", ignoreCase = true) ||
                id.contains("Py", ignoreCase = false) && (id.contains("Sdk") || id.contains("sdk"))
        }

        val projectSdk = runCatching { ProjectRootManager.getInstance(project).projectSdk }.getOrNull()
        if (isPythonSdk(projectSdk)) return projectSdk

        val modules = runCatching {
            com.intellij.openapi.module.ModuleManager.getInstance(project).modules.toList()
        }.getOrDefault(emptyList())
        val ordered = if (basePath.isNullOrBlank()) {
            modules
        } else {
            modules.filter { module ->
                runCatching {
                    com.intellij.openapi.roots.ModuleRootManager.getInstance(module).contentRoots.any {
                        isUnderBase(it.path, basePath)
                    }
                }.getOrDefault(false)
            }.ifEmpty { modules }
        }
        for (module in ordered) {
            val sdk = runCatching {
                com.intellij.openapi.roots.ModuleRootManager.getInstance(module).sdk
            }.getOrNull()
            if (isPythonSdk(sdk)) return sdk
        }
        return null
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
        val pythonIde = runCatching { readPythonIde(project, basePath) }
            .getOrElse {
                LOG.warn("python IDE model probe failed (degrading): ${it.message}")
                PythonIdeFacts(pluginAvailable = true, failed = true)
            }
        val webIde = runCatching { readWebIde(project, basePath) }
            .getOrElse {
                LOG.warn("webstorm IDE model probe failed (degrading): ${it.message}")
                WebIdeFacts(pluginAvailable = true, failed = true)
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
        val pythonProbes = pythonProbeSnapshot(project, signals, pythonIde, env, state, now, homeDir)
        val webProbes = webProbeSnapshot(signals, webIde, env, state, now, homeDir)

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

        val python = runCatching {
            ReadAction.compute<ToolFacts?, Exception> {
                combinePython(
                    signals = signals,
                    ide = pythonIde,
                    env = env,
                    probes = pythonProbes,
                    homeDir = homeDir,
                )
            }
        }.onFailure { LOG.warn("python build env failed (degrading): ${it.message}") }.getOrNull()

        val webstorm = runCatching {
            ReadAction.compute<ToolFacts?, Exception> {
                combineWebstorm(
                    signals = signals,
                    ide = webIde,
                    env = env,
                    probes = webProbes,
                    homeDir = homeDir,
                )
            }
        }.onFailure { LOG.warn("webstorm build env failed (degrading): ${it.message}") }.getOrNull()

        val snapshot = BuildEnvSnapshot(maven = maven, gradle = gradle, python = python, webstorm = webstorm)
        maybeProbeVersions(project, state, snapshot, env)
        return snapshot
    }

    private fun webProbeSnapshot(
        signals: ProjectSignals,
        ide: WebIdeFacts,
        env: Map<String, String>,
        state: PiIdeEnvState,
        now: Long,
        homeDir: String,
    ): WebProbeSnapshot {
        val manager = ide.manager.takeIf { it in WEB_MANAGERS } ?: signals.webManager.ifBlank { NPM }
        val managerExecutable = webManagerExecutable(manager, ide.managerPath, env, homeDir, OsProcess.isWindows, signals.root)
        val tscExecutable = webToolExecutable(TYPESCRIPT, env, homeDir, OsProcess.isWindows, signals.root)
        val targets = linkedMapOf(manager to managerExecutable, TYPESCRIPT to tscExecutable)
        val versions = linkedMapOf<String, String>()
        val pending = linkedSetOf<String>()
        for ((toolId, executable) in targets) {
            if (executable.isNullOrBlank()) continue
            val key = webProbeKey(toolId, executable)
            val cached = state.buildVersionProbes[key]
            val cachedVersion = cached?.version?.takeIf { it.isNotBlank() }
            val ttl = if (cachedVersion != null) PROBE_TTL_MS else PROBE_FAIL_TTL_MS
            val fresh = cached != null && now - cached.atMs < ttl
            if (cachedVersion != null) versions[toolId] = cachedVersion
            if (!fresh) pending.add(toolId)
        }
        return WebProbeSnapshot(versions = versions, pending = pending)
    }

    internal fun webProbeKey(toolId: String, executable: String): String =
        "webstorm|$toolId|${File(executable).absolutePath}"

    private fun pythonProbeSnapshot(
        project: Project,
        signals: ProjectSignals,
        ide: PythonIdeFacts,
        env: Map<String, String>,
        state: PiIdeEnvState,
        now: Long,
        homeDir: String,
    ): PythonProbeSnapshot {
        val isWindows = OsProcess.isWindows
        val ideInterpreter = ide.interpreter?.takeIf { it.isNotBlank() }
        val virtualEnv = env["VIRTUAL_ENV"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() }
        val condaPrefix = env["CONDA_PREFIX"]?.trim()?.trim('"')?.takeIf { it.isNotEmpty() }
        val projectVenv = signals.pythonVenvPath?.let { venvRootFrom(signals, it) }?.path
        val condaDir = signals.pythonCondaPath?.let { condaRoot(signals, it) }?.path

        val interpreter = ideInterpreter
            ?: virtualEnv?.let { pythonExecutableIn(it, isWindows) }
            ?: condaPrefix?.let { pythonExecutableIn(it, isWindows) }
            ?: projectVenv?.let { pythonExecutableIn(it, isWindows) }
            ?: condaDir?.let { pythonExecutableIn(it, isWindows) }
            ?: pathPython(env, homeDir, isWindows)
        val envPath = ide?.environmentPath?.takeIf { it.isNotBlank() }
            ?: virtualEnv
            ?: condaPrefix
            ?: projectVenv
            ?: condaDir
            ?: interpreter?.let { environmentRootFor(it, isWindows) }.orEmpty()
        val manager = firstNonBlank(
            if (env["UV_PROJECT_ENVIRONMENT"] != null) "uv" else null,
            if (signals.pythonUv || signals.pythonVenvCreatedByUv) "uv" else null,
            if (signals.pythonPoetry) "poetry" else null,
            if (signals.pythonConda || condaPrefix != null || condaDir != null) "conda" else null,
            if (ideInterpreter != null) ide.environmentType else null,
            "venv",
        ).orEmpty()

        val executables = linkedMapOf(
            PYTHON to interpreter,
            PIP to pipExecutable(interpreter, envPath, env, isWindows),
            UV to resolveToolExecutable(UV, env, homeDir, isWindows),
            POETRY to resolveToolExecutable(POETRY, env, homeDir, isWindows),
            CONDA to resolveToolExecutable(CONDA, env, homeDir, isWindows),
        )

        val versions = linkedMapOf<String, String>()
        val pending = linkedSetOf<String>()
        for ((toolId, executable) in executables) {
            if (executable.isNullOrBlank()) continue
            val key = probeKey(toolId, executable)
            val cached = state.buildVersionProbes[key]
            val cachedVersion = cached?.version?.takeIf { it.isNotBlank() }
            val ttl = if (cachedVersion != null) PROBE_TTL_MS else PROBE_FAIL_TTL_MS
            val fresh = cached != null && now - cached.atMs < ttl
            if (cachedVersion != null) versions[toolId] = cachedVersion
            if (!fresh) pending.add(toolId)
        }
        return PythonProbeSnapshot(versions = versions, pending = pending)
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
                    if (tool.id == PYTHON) {
                        probePythonTools(project, state, tool, env)
                    } else if (tool.id == WEBSTORM) {
                        probeWebTools(project, state, tool, env)
                    } else {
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

    private fun probePythonTools(
        project: Project,
        state: PiIdeEnvState,
        tool: ToolFacts,
        env: Map<String, String>,
    ) {
        val isWindows = OsProcess.isWindows
        val interpreter = tool.home.ifBlank { null }
        val envPath = tool.gradleUserHome.ifBlank { null }
        val targets = linkedMapOf(
            PYTHON to interpreter,
            PIP to pipExecutable(interpreter, envPath.orEmpty(), env, isWindows),
            UV to resolveToolExecutable(UV, env, System.getProperty("user.home") ?: "", isWindows),
            POETRY to resolveToolExecutable(POETRY, env, System.getProperty("user.home") ?: "", isWindows),
            CONDA to resolveToolExecutable(CONDA, env, System.getProperty("user.home") ?: "", isWindows),
        )
        val now = System.currentTimeMillis()
        for ((toolId, executable) in targets) {
            if (project.isDisposed) break
            if (executable.isNullOrBlank()) continue
            val key = probeKey(toolId, executable)
            val cached = state.buildVersionProbes[key]
            val cachedVersion = cached?.version?.takeIf { it.isNotBlank() }
            val ttl = if (cachedVersion != null) PROBE_TTL_MS else PROBE_FAIL_TTL_MS
            if (cached != null && now - cached.atMs < ttl) continue
            val version = runCatching {
                probeVersion(toolId, executable, prependPath = interpreter?.let { File(it).parentFile?.path })
            }.getOrNull()
            state.buildVersionProbes[key] = CachedProbe(version, System.currentTimeMillis())
        }
    }

    private fun probeWebTools(
        project: Project,
        state: PiIdeEnvState,
        tool: ToolFacts,
        env: Map<String, String>,
    ) {
        val homeDir = System.getProperty("user.home") ?: ""
        val root = project.basePath
        val targets = linkedMapOf(
            tool.wrapperPath.ifBlank { NPM } to tool.home.ifBlank { null },
            TYPESCRIPT to webToolExecutable(TYPESCRIPT, env, homeDir, OsProcess.isWindows, root),
        )
        val now = System.currentTimeMillis()
        for ((toolId, executable) in targets) {
            if (project.isDisposed) break
            if (executable.isNullOrBlank()) continue
            val key = webProbeKey(toolId, executable)
            val cached = state.buildVersionProbes[key]
            val cachedVersion = cached?.version?.takeIf { it.isNotBlank() }
            val ttl = if (cachedVersion != null) PROBE_TTL_MS else PROBE_FAIL_TTL_MS
            if (cached != null && now - cached.atMs < ttl) continue
            val version = runCatching { probeVersion(toolId, executable) }.getOrNull()
            state.buildVersionProbes[key] = CachedProbe(version, System.currentTimeMillis())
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
        homeDir: String = "",
    ): String? {
        val binNames = when (toolId) {
            MAVEN -> if (isWindows) listOf("mvn.cmd", "mvn.bat", "mvn.exe", "mvn") else listOf("mvn")
            GRADLE -> if (isWindows) listOf("gradle.bat", "gradle.cmd", "gradle.exe", "gradle") else listOf("gradle")
            PYTHON -> if (isWindows) listOf("python.exe", "python.cmd", "python") else listOf("python3", "python")
            PIP -> if (isWindows) listOf("pip.exe", "pip.cmd", "pip") else listOf("pip3", "pip")
            UV -> if (isWindows) listOf("uv.exe", "uv.cmd", "uv.bat", "uv") else listOf("uv")
            POETRY -> if (isWindows) listOf("poetry.exe", "poetry.cmd", "poetry.bat", "poetry") else listOf("poetry")
            CONDA -> if (isWindows) listOf("conda.exe", "conda.cmd", "conda") else listOf("conda")
            NPM, PNPM, YARN, BUN, TYPESCRIPT ->
                if (isWindows) listOf("$toolId.cmd", "$toolId.exe", "$toolId.bat", toolId) else listOf(toolId)
            else -> emptyList()
        }
        home?.takeIf { it.isNotBlank() }?.let { dir ->
            val roots = buildList {
                add(if (toolId == MAVEN || toolId == GRADLE) File(dir, "bin") else File(dir))
                if (toolId == CONDA || toolId == PYTHON || toolId == PIP || toolId == POETRY) {
                    add(File(dir, "Scripts"))
                    add(File(dir, "bin"))
                }
                if (toolId == CONDA) add(File(dir, "condabin"))
            }
            for (root in roots) {
                val names = when {
                    toolId == CONDA && root.name == "condabin" ->
                        listOf("conda.bat", "conda.exe", "conda.cmd", "conda")
                    root.name.lowercase() in setOf("scripts", "bin") && toolId != MAVEN && toolId != GRADLE ->
                        binNames + if (isWindows) {
                            listOf("uv.exe", "uv.cmd", "uv.bat", "poetry.exe", "poetry.cmd", "poetry.bat", "pip.exe", "pip.cmd", "python.exe", "python.cmd")
                        } else {
                            emptyList()
                        }
                    else -> binNames
                }
                for (name in names) {
                    val file = File(root, name)
                    if (file.isFile) return file.absolutePath
                }
            }
        }
        val pathDirs = env["PATH"]
            ?.split(File.pathSeparator)
            ?.map { it.trim().trim('"') }
            ?.filter { it.isNotEmpty() }
            .orEmpty()
        for (dir in pathDirs) {
            if (toolId == PYTHON && isWindows && homeDir.isNotBlank() && samePath(dir, File(homeDir, "WindowsApps").path)) {
                continue
            }
            for (name in binNames) {
                val file = File(dir, name)
                if (file.isFile) return file.absolutePath
            }
        }
        // Common per-user install dirs not always on the IDE's inherited PATH.
        if (homeDir.isNotBlank()) {
            val extraRoots: List<File> = when (toolId) {
                UV -> listOf(
                    File(homeDir, ".local/bin"),
                    File(homeDir, ".cargo/bin"),
                )
                POETRY -> listOf(
                    File(homeDir, ".local/bin"),
                    File(homeDir, ".poetry/bin"),
                )
                CONDA -> listOf(
                    File(homeDir, "miniconda3"),
                    File(homeDir, "anaconda3"),
                    File(homeDir, "miniforge3"),
                    File(homeDir, "mambaforge"),
                )
                else -> emptyList()
            }
            for (root in extraRoots) {
                val subDirs = buildList {
                    add(root)
                    add(File(root, "bin"))
                    add(File(root, "Scripts"))
                    add(File(root, "condabin"))
                }
                for (sub in subDirs) {
                    val names = if (sub.name == "condabin") {
                        listOf("conda.bat", "conda.exe", "conda.cmd", "conda") +
                            (if (isWindows) listOf("uv.exe", "uv.cmd", "uv.bat", "poetry.exe", "poetry.cmd", "poetry.bat") else emptyList())
                    } else {
                        binNames
                    }
                    for (name in names) {
                        val file = File(sub, name)
                        if (file.isFile) return file.absolutePath
                    }
                }
            }
        }
        return null
    }

    /** Version flag per tool. */
    fun probeArgs(toolId: String, executable: String): List<String> = when (toolId) {
        MAVEN -> listOf(executable, "-v")
        GRADLE -> listOf(executable, "--version")
        PYTHON, PIP, UV, POETRY, CONDA -> listOf(executable, "--version")
        NPM, PNPM, YARN, BUN, TYPESCRIPT -> listOf(executable, "--version")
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
        prependPath: String? = null,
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
        prependPath?.takeIf { it.isNotBlank() }?.let { dir ->
            val current = pb.environment()["PATH"]
            pb.environment()["PATH"] = listOfNotNull(dir, current).joinToString(File.pathSeparator)
        }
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
