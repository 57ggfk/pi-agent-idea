package dev.pi.agent.manage

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Issue #41 phase 1: Maven / Gradle build environment facts.
 *
 * Everything in [PiBuildEnv] is pure data + pure functions so the whole matrix
 * (project files, wrapper, IDE model, JDK, home, local repo, missing plugin,
 * probe failure) is pinned without an IDE project or a real Maven/Gradle JVM.
 */
class PiBuildEnvTest {

    private fun tempDir(): File = Files.createTempDirectory("pi-build-env-test").toFile().also {
        it.deleteOnExit()
    }

    private fun write(root: File, relative: String, text: String = "") {
        val file = File(root, relative)
        file.parentFile?.mkdirs()
        file.writeText(text)
        file.deleteOnExit()
    }

    private fun writeExecutable(root: File, relative: String, text: String = "#!/bin/sh\n"): File {
        val file = File(root, relative)
        file.parentFile?.mkdirs()
        file.writeText(text)
        file.deleteOnExit()
        return file
    }

    private fun normalized(path: String): String = path.replace('\\', '/')

    private val mavenSignals = PiBuildEnv.ProjectSignals(
        markers = listOf("pom.xml"),
        maven = true,
        mavenWrapper = true,
        mavenWrapperPath = "mvnw",
        mavenWrapperVersion = "3.9.9",
    )

    private val gradleSignals = PiBuildEnv.ProjectSignals(
        markers = listOf("build.gradle.kts", "settings.gradle.kts"),
        gradle = true,
        gradleWrapper = true,
        gradleWrapperPath = "gradlew",
        gradleWrapperVersion = "8.14.4",
    )

    @Test
    fun `wrapper distributionUrl yields the pinned version`() {
        assertEquals(
            "3.9.9",
            PiBuildEnv.parseWrapperVersion(
                PiBuildEnv.MAVEN,
                "https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip",
            ),
        )
        assertEquals(
            "3.9.9",
            PiBuildEnv.parseWrapperVersion(
                PiBuildEnv.MAVEN,
                "https\\://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip",
            ),
        )
        assertEquals(
            "8.14.4",
            PiBuildEnv.parseWrapperVersion(
                PiBuildEnv.GRADLE,
                "https\\://services.gradle.org/distributions/gradle-8.14.4-bin.zip",
            ),
        )
        assertEquals(
            "8.0-rc-1",
            PiBuildEnv.parseWrapperVersion(
                PiBuildEnv.GRADLE,
                "https://services.gradle.org/distributions/gradle-8.0-rc-1-all.zip",
            ),
        )
        assertNull(PiBuildEnv.parseWrapperVersion(PiBuildEnv.MAVEN, null))
        assertNull(PiBuildEnv.parseWrapperVersion(PiBuildEnv.MAVEN, "   "))
        assertNull(PiBuildEnv.parseWrapperVersion(PiBuildEnv.MAVEN, "https://example.com/not-a-maven-zip"))
        assertNull(PiBuildEnv.parseWrapperVersion(PiBuildEnv.GRADLE, "https://example.com/gradle.zip"))
        assertNull(PiBuildEnv.parseWrapperVersion("other", "gradle-8.14.4-bin.zip"))
    }

    @Test
    fun `project scan detects maven gradle wrappers and versions`() {
        val mavenRoot = tempDir()
        write(mavenRoot, "pom.xml", "<project/>")
        write(mavenRoot, "mvnw", "#!/bin/sh")
        write(
            mavenRoot,
            ".mvn/wrapper/maven-wrapper.properties",
            "distributionUrl=https\\://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.9/apache-maven-3.9.9-bin.zip\n",
        )
        val maven = PiBuildEnv.scanProject(mavenRoot)
        assertTrue(maven.maven)
        assertFalse(maven.gradle)
        assertTrue(maven.mavenWrapper)
        assertEquals("mvnw", maven.mavenWrapperPath)
        assertEquals("3.9.9", maven.mavenWrapperVersion)
        assertTrue("pom.xml" in maven.markers)

        val gradleRoot = tempDir()
        write(gradleRoot, "build.gradle.kts", "plugins {}")
        write(gradleRoot, "settings.gradle.kts", "rootProject.name = \"demo\"")
        write(gradleRoot, "gradlew", "#!/bin/sh")
        write(
            gradleRoot,
            "gradle/wrapper/gradle-wrapper.properties",
            "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.4-bin.zip\n",
        )
        val gradle = PiBuildEnv.scanProject(gradleRoot)
        assertFalse(gradle.maven)
        assertTrue(gradle.gradle)
        assertTrue(gradle.gradleWrapper)
        assertEquals("gradlew", gradle.gradleWrapperPath)
        assertEquals("8.14.4", gradle.gradleWrapperVersion)
        assertTrue("build.gradle.kts" in gradle.markers)
        assertTrue("settings.gradle.kts" in gradle.markers)

        val empty = PiBuildEnv.scanProject(tempDir())
        assertFalse(empty.maven)
        assertFalse(empty.gradle)
        assertTrue(empty.markers.isEmpty())
        assertNull(empty.mavenWrapperPath)
        assertNull(empty.gradleWrapperPath)
    }

    @Test
    fun `a wrapper without a build file still identifies the project`() {
        val root = tempDir()
        write(root, "mvnw.cmd", "@echo off")
        val signals = PiBuildEnv.scanProject(root)
        assertTrue(signals.maven)
        assertTrue(signals.mavenWrapper)
        assertEquals("mvnw.cmd", signals.mavenWrapperPath)
        assertNull(signals.mavenWrapperVersion)

        val gradleRoot = tempDir()
        write(gradleRoot, "gradlew.bat", "@echo off")
        val gradleSignals = PiBuildEnv.scanProject(gradleRoot)
        assertTrue(gradleSignals.gradle)
        assertTrue(gradleSignals.gradleWrapper)
        assertEquals("gradlew.bat", gradleSignals.gradleWrapperPath)
    }

    @Test
    fun `maven facts combine ide model wrapper jdk and local repo`() {
        val ide = PiBuildEnv.MavenIdeFacts(
            pluginAvailable = true,
            projectDetected = true,
            projectCount = 4,
            rootProject = "com.example:demo:1.0.0",
            home = "/opt/apache-maven-3.9.9",
            localRepo = "/home/u/.m2/repository",
            jreName = "#USE_PROJECT_JDK",
        )
        val sdk = PiBuildEnv.SdkFacts("Oracle JDK 21", "21.0.1", "/opt/jdk-21")
        val facts = PiBuildEnv.combineMaven(
            signals = mavenSignals,
            ide = ide,
            env = emptyMap(),
            projectSdk = sdk,
            settingsXml = null,
            probeVersion = null,
            probing = false,
            homeDir = "/home/u",
        )!!
        assertEquals("maven", facts.id)
        assertEquals("Maven", facts.name)
        assertTrue(facts.detected)
        assertTrue(facts.wrapper)
        assertEquals("mvnw", facts.wrapperPath)
        assertEquals("3.9.9", facts.wrapperVersion)
        assertEquals("3.9.9", facts.version)
        assertEquals("wrapper properties", facts.versionSource)
        assertEquals("/opt/apache-maven-3.9.9", facts.home)
        assertEquals("IDE Maven settings", facts.homeSource)
        assertEquals("Oracle JDK 21 (21.0.1)", facts.jdk)
        assertEquals("/opt/jdk-21", facts.jdkHome)
        assertTrue(facts.jdkSource.contains("project SDK"), facts.jdkSource)
        assertEquals("/home/u/.m2/repository", facts.localRepo)
        assertEquals(4, facts.projectCount)
        assertEquals("com.example:demo:1.0.0", facts.rootProject)
        assertEquals("IDE Maven model", facts.modelSource)
        assertFalse(facts.degraded)
        assertEquals("", facts.note)
    }

    @Test
    fun `maven without the plugin degrades to project files and environment`() {
        val env = mapOf("MAVEN_HOME" to "/opt/maven", "JAVA_HOME" to "/opt/jdk-17")
        val facts = PiBuildEnv.combineMaven(
            signals = mavenSignals,
            ide = PiBuildEnv.MavenIdeFacts(pluginAvailable = false),
            env = env,
            projectSdk = null,
            settingsXml = null,
            probeVersion = null,
            probing = false,
            homeDir = "/home/u",
        )!!
        assertTrue(facts.detected)
        assertTrue(facts.degraded)
        assertEquals("/opt/maven", facts.home)
        assertEquals("MAVEN_HOME", facts.homeSource)
        assertEquals("3.9.9", facts.version)
        assertEquals("JAVA_HOME", facts.jdk)
        assertEquals("/opt/jdk-17", facts.jdkHome)
        assertEquals("project files", facts.modelSource)
        assertTrue(facts.note.contains("plugin", ignoreCase = true), facts.note)
        assertNull(facts.projectCount)
    }

    @Test
    fun `maven without an ide model read failure degrades cleanly`() {
        val facts = PiBuildEnv.combineMaven(
            signals = PiBuildEnv.ProjectSignals(markers = listOf("pom.xml"), maven = true),
            ide = PiBuildEnv.MavenIdeFacts(pluginAvailable = true, failed = true),
            env = mapOf("M2_HOME" to "/opt/m2"),
            projectSdk = null,
            settingsXml = null,
            probeVersion = null,
            probing = false,
            homeDir = "/home/u",
        )!!
        assertTrue(facts.degraded)
        assertEquals("/opt/m2", facts.home)
        assertEquals("M2_HOME", facts.homeSource)
        assertTrue(facts.note.contains("failed", ignoreCase = true), facts.note)
    }

    @Test
    fun `maven local repository falls back to settings xml and then the default`() {
        val signals = PiBuildEnv.ProjectSignals(markers = listOf("pom.xml"), maven = true)
        val ide = PiBuildEnv.MavenIdeFacts(pluginAvailable = true, projectDetected = true, home = "/opt/maven")
        val xml = "<settings><localRepository>~/custom-repo</localRepository></settings>"
        val withSettings = PiBuildEnv.combineMaven(
            signals, ide, emptyMap(), null, xml, null, false, "/home/u",
        )!!
        assertTrue(
            normalized(withSettings.localRepo).endsWith("/home/u/custom-repo"),
            withSettings.localRepo,
        )
        assertTrue(withSettings.localRepoSource.contains("settings.xml"), withSettings.localRepoSource)

        val default = PiBuildEnv.combineMaven(
            signals, ide, emptyMap(), null, null, null, false, "/home/u",
        )!!
        assertTrue(
            normalized(default.localRepo).endsWith("/home/u/.m2/repository"),
            default.localRepo,
        )
        assertEquals("default", default.localRepoSource)

        val fromIde = PiBuildEnv.combineMaven(
            signals,
            ide.copy(localRepo = "/ide/repo"),
            emptyMap(),
            null,
            xml,
            null,
            false,
            "/home/u",
        )!!
        assertEquals("/ide/repo", fromIde.localRepo)
        assertEquals("IDE Maven settings", fromIde.localRepoSource)
    }

    @Test
    fun `maven is absent when neither files nor the ide model detect it`() {
        assertNull(
            PiBuildEnv.combineMaven(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.MavenIdeFacts(pluginAvailable = false),
                emptyMap(),
                null,
                null,
                null,
                false,
                "/home/u",
            ),
        )
        assertNull(
            PiBuildEnv.combineMaven(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.MavenIdeFacts(pluginAvailable = true, projectDetected = false),
                emptyMap(),
                null,
                null,
                null,
                false,
                "/home/u",
            ),
        )
    }

    @Test
    fun `gradle facts prefer the ide model version and resolve a named jdk`() {
        val ide = PiBuildEnv.GradleIdeFacts(
            pluginAvailable = true,
            projectDetected = true,
            projectCount = 2,
            rootProject = "demo",
            home = "/opt/gradle-8.14.4",
            userHome = "/home/u/.gradle",
            version = "8.14.4",
            jvmSpec = "corretto-17",
        )
        val lookup: (String) -> PiBuildEnv.SdkFacts? = { name ->
            if (name == "corretto-17") PiBuildEnv.SdkFacts("corretto-17", "17.0.12", "/opt/jdk17") else null
        }
        val facts = PiBuildEnv.combineGradle(
            signals = gradleSignals,
            ide = ide,
            env = emptyMap(),
            projectSdk = null,
            probeVersion = null,
            probing = false,
            homeDir = "/home/u",
            lookupJdk = lookup,
        )!!
        assertEquals("gradle", facts.id)
        assertEquals("Gradle", facts.name)
        assertTrue(facts.detected)
        assertTrue(facts.wrapper)
        assertEquals("gradlew", facts.wrapperPath)
        assertEquals("8.14.4", facts.version)
        assertEquals("IDE Gradle model", facts.versionSource)
        assertEquals("/opt/gradle-8.14.4", facts.home)
        assertEquals("IDE Gradle settings", facts.homeSource)
        assertEquals("/home/u/.gradle", facts.gradleUserHome)
        assertEquals("IDE Gradle settings", facts.gradleUserHomeSource)
        assertEquals("corretto-17 (17.0.12)", facts.jdk)
        assertEquals("/opt/jdk17", facts.jdkHome)
        assertEquals("Gradle JVM", facts.jdkSource)
        assertEquals(2, facts.projectCount)
        assertEquals("demo", facts.rootProject)
        assertEquals("IDE Gradle model", facts.modelSource)
        assertFalse(facts.degraded)
    }

    @Test
    fun `gradle without the plugin degrades to wrapper files and environment`() {
        val env = mapOf(
            "GRADLE_HOME" to "/opt/gradle",
            "GRADLE_USER_HOME" to "/cache/gradle",
            "JAVA_HOME" to "/opt/jdk-21",
        )
        val facts = PiBuildEnv.combineGradle(
            signals = gradleSignals,
            ide = PiBuildEnv.GradleIdeFacts(pluginAvailable = false),
            env = env,
            projectSdk = null,
            probeVersion = null,
            probing = false,
            homeDir = "/home/u",
        )!!
        assertTrue(facts.detected)
        assertTrue(facts.degraded)
        assertEquals("8.14.4", facts.version)
        assertEquals("wrapper properties", facts.versionSource)
        assertEquals("/opt/gradle", facts.home)
        assertEquals("GRADLE_HOME", facts.homeSource)
        assertEquals("/cache/gradle", facts.gradleUserHome)
        assertEquals("GRADLE_USER_HOME", facts.gradleUserHomeSource)
        assertEquals("JAVA_HOME", facts.jdk)
        assertEquals("/opt/jdk-21", facts.jdkHome)
        assertEquals("project files", facts.modelSource)
        assertTrue(facts.note.contains("plugin", ignoreCase = true), facts.note)
    }

    @Test
    fun `gradle version falls back from the ide model to wrapper and home path`() {
        val ide = PiBuildEnv.GradleIdeFacts(pluginAvailable = true, projectDetected = true, home = "/opt/gradle-8.10")
        val wrapperWins = PiBuildEnv.combineGradle(
            gradleSignals, ide, emptyMap(), null, null, false, "/home/u",
        )!!
        assertEquals("8.14.4", wrapperWins.version)
        assertEquals("wrapper properties", wrapperWins.versionSource)

        val noWrapper = PiBuildEnv.combineGradle(
            PiBuildEnv.ProjectSignals(markers = listOf("build.gradle"), gradle = true),
            ide,
            emptyMap(),
            null,
            null,
            false,
            "/home/u",
        )!!
        assertEquals("8.10", noWrapper.version)
        assertEquals("home path", noWrapper.versionSource)
        assertEquals("", noWrapper.wrapperPath)
        assertFalse(noWrapper.wrapper)
    }

    @Test
    fun `gradle default user home is used when nothing configures it`() {
        val facts = PiBuildEnv.combineGradle(
            gradleSignals,
            PiBuildEnv.GradleIdeFacts(pluginAvailable = true, projectDetected = true),
            emptyMap(),
            null,
            null,
            false,
            "/home/u",
        )!!
        assertTrue(normalized(facts.gradleUserHome).endsWith("/home/u/.gradle"), facts.gradleUserHome)
        assertEquals("default", facts.gradleUserHomeSource)
    }

    @Test
    fun `gradle is absent when neither files nor the ide model detect it`() {
        assertNull(
            PiBuildEnv.combineGradle(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.GradleIdeFacts(pluginAvailable = false),
                emptyMap(),
                null,
                null,
                false,
                "/home/u",
            ),
        )
        assertNull(
            PiBuildEnv.combineGradle(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.GradleIdeFacts(pluginAvailable = true, projectDetected = false),
                emptyMap(),
                null,
                null,
                false,
                "/home/u",
            ),
        )
    }

    @Test
    fun `jdk macros resolve project sdk java home named sdk and internal jre`() {
        val sdk = PiBuildEnv.SdkFacts("Project JDK", "17", "/p/jdk")
        val env = mapOf("JAVA_HOME" to "/env/jdk")

        val projectSdk = PiBuildEnv.resolveJdk("#USE_PROJECT_JDK", sdk, env, { null }, "Maven runner JRE")!!
        assertEquals("Project JDK (17)", projectSdk.display())
        assertEquals("/p/jdk", projectSdk.home)
        assertTrue(projectSdk.source.contains("project SDK"), projectSdk.source)

        val javaHome = PiBuildEnv.resolveJdk("#JAVA_HOME", sdk, env, { null }, "Gradle JVM")!!
        assertEquals("JAVA_HOME", javaHome.name)
        assertEquals("/env/jdk", javaHome.home)
        assertEquals("Gradle JVM → JAVA_HOME", javaHome.source)

        val named = PiBuildEnv.resolveJdk("corretto-17", sdk, env, { name ->
            if (name == "corretto-17") PiBuildEnv.SdkFacts("corretto-17", "17.0.12", "/opt/jdk17") else null
        }, "Maven runner JRE")!!
        assertEquals("corretto-17 (17.0.12)", named.display())
        assertEquals("/opt/jdk17", named.home)
        assertEquals("Maven runner JRE", named.source)

        val missingNamed = PiBuildEnv.resolveJdk("missing-jdk", sdk, env, { null }, "Gradle JVM")!!
        assertEquals("missing-jdk", missingNamed.name)
        assertTrue(missingNamed.source.contains("not found"), missingNamed.source)

        val internal = PiBuildEnv.resolveJdk("#JAVA_INTERNAL", sdk, env, { null }, "Maven runner JRE")!!
        assertTrue(internal.name.contains("internal", ignoreCase = true), internal.name)

        // No explicit JVM spec → project SDK, then JAVA_HOME.
        assertEquals("Project JDK (17)", PiBuildEnv.resolveJdk(null, sdk, env, { null }, "Gradle JVM")!!.display())
        assertEquals("JAVA_HOME", PiBuildEnv.resolveJdk(null, null, env, { null }, "Gradle JVM")!!.name)
        assertNull(PiBuildEnv.resolveJdk(null, null, emptyMap(), { null }, "Gradle JVM"))
    }

    @Test
    fun `probe output is parsed per tool and garbage is rejected`() {
        assertEquals(
            "3.9.9",
            PiBuildEnv.parseProbeVersion(PiBuildEnv.MAVEN, "Apache Maven 3.9.9 (848867e 2024-08-20T12:00:00Z)"),
        )
        assertEquals(
            "8.14.4",
            PiBuildEnv.parseProbeVersion(
                PiBuildEnv.GRADLE,
                "------------------------------------------------------------\nGradle 8.14.4\n------------------------------------------------------------",
            ),
        )
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.MAVEN, "not maven output"))
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.GRADLE, ""))
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.GRADLE, "Gradle version is not this line"))
    }

    @Test
    fun `cached probe fills an unknown version and failure stays unknown`() {
        val signals = PiBuildEnv.ProjectSignals(markers = listOf("pom.xml"), maven = true)
        val ide = PiBuildEnv.MavenIdeFacts(pluginAvailable = true, projectDetected = true, home = "/opt/maven")

        val probed = PiBuildEnv.combineMaven(
            signals, ide, emptyMap(), null, null, "3.9.9", false, "/home/u",
        )!!
        assertEquals("3.9.9", probed.version)
        assertEquals("mvn -v", probed.versionSource)
        assertFalse(probed.probing)

        val failed = PiBuildEnv.combineMaven(
            signals, ide, emptyMap(), null, null, null, false, "/home/u",
        )!!
        assertEquals("", failed.version)
        assertEquals("", failed.versionSource)
        assertFalse(failed.probing)

        val pending = PiBuildEnv.combineMaven(
            signals, ide, emptyMap(), null, null, null, true, "/home/u",
        )!!
        assertTrue(pending.probing)
    }

    @Test
    fun `probe runner parses output and reports failures without a real tool`() {
        var captured: List<String> = emptyList()
        val maven = PiBuildEnv.probeVersion(
            PiBuildEnv.MAVEN,
            "/fake/mvn",
            runner = { pb, _ ->
                captured = pb.command()
                CliResult(0, "Apache Maven 3.9.9 (abc)\nMaven home: /opt/maven", "")
            },
        )
        assertEquals("3.9.9", maven)
        assertTrue(captured.any { it == "-v" }, captured.toString())

        val gradle = PiBuildEnv.probeVersion(
            PiBuildEnv.GRADLE,
            "/fake/gradle",
            runner = { pb, _ ->
                captured = pb.command()
                CliResult(0, "Gradle 8.14.4\n", "")
            },
        )
        assertEquals("8.14.4", gradle)
        assertTrue(captured.any { it == "--version" }, captured.toString())

        val failed = PiBuildEnv.probeVersion(
            PiBuildEnv.MAVEN,
            "/fake/mvn",
            runner = { _, _ -> CliResult(1, "", "boom") },
        )
        assertNull(failed)
    }

    @Test
    fun `probe executable prefers home bin then PATH and never runs a wrapper`() {
        val wrapperRoot = tempDir()
        write(wrapperRoot, "mvnw", "#!/bin/sh")
        write(wrapperRoot, "mvnw.cmd", "@echo off")
        // Wrapper scripts are not probed: on a cold cache they may download a distribution.
        assertNull(PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, null, emptyMap(), isWindows = false))
        assertNull(PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, null, emptyMap(), isWindows = true))

        val winHome = tempDir()
        write(winHome, "bin/mvn.cmd", "@echo off")
        assertEquals(
            File(winHome, "bin/mvn.cmd").absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, winHome.absolutePath, emptyMap(), isWindows = true),
        )
        val home = tempDir()
        write(home, "bin/gradle", "#!/bin/sh")
        assertEquals(
            File(home, "bin/gradle").absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.GRADLE, home.absolutePath, emptyMap(), isWindows = false),
        )

        val bin = tempDir()
        write(bin, "gradle.bat", "@echo off")
        assertEquals(
            File(bin, "gradle.bat").absolutePath,
            PiBuildEnv.probeExecutable(
                PiBuildEnv.GRADLE,
                null,
                mapOf("PATH" to bin.absolutePath),
                isWindows = true,
            ),
        )
        assertNull(PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, null, emptyMap(), isWindows = false))
    }

    @Test
    fun `probe args spell the version flag per tool`() {
        assertEquals(listOf("/x/mvn", "-v"), PiBuildEnv.probeArgs(PiBuildEnv.MAVEN, "/x/mvn"))
        assertEquals(listOf("/x/gradle", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.GRADLE, "/x/gradle"))
    }

    @Test
    fun `settings xml local repository parsing handles comments and placeholders`() {
        assertEquals(
            "/opt/repo",
            PiBuildEnv.localRepositoryFromSettings(
                "<settings><localRepository>/opt/repo</localRepository></settings>",
                "/home/u",
            ),
        )
        assertNull(
            PiBuildEnv.localRepositoryFromSettings(
                "<settings><!-- <localRepository>/old</localRepository> --></settings>",
                "/home/u",
            ),
        )
        val withPlaceholder = PiBuildEnv.localRepositoryFromSettings(
            "<settings><localRepository>\${user.home}/repo</localRepository></settings>",
            "/home/u",
        )!!
        assertTrue(normalized(withPlaceholder).endsWith("/home/u/repo"), withPlaceholder)
        val withTilde = PiBuildEnv.localRepositoryFromSettings(
            "<settings><localRepository>~/.m2/custom</localRepository></settings>",
            "/home/u",
        )!!
        assertTrue(normalized(withTilde).endsWith("/home/u/.m2/custom"), withTilde)
        assertNull(PiBuildEnv.localRepositoryFromSettings(null, "/home/u"))
    }

    @Test
    fun `snapshot tiers render build facts and skip undetected tools`() {
        val maven = PiBuildEnv.combineMaven(
            mavenSignals,
            PiBuildEnv.MavenIdeFacts(
                pluginAvailable = true,
                projectDetected = true,
                projectCount = 4,
                rootProject = "com.example:demo:1.0.0",
                home = "/opt/apache-maven-3.9.9",
                localRepo = "/home/u/.m2/repository",
                jreName = "#USE_PROJECT_JDK",
            ),
            emptyMap(),
            PiBuildEnv.SdkFacts("Oracle JDK 21", "21.0.1", "/opt/jdk-21"),
            null,
            null,
            false,
            "/home/u",
        )!!
        val gradle = PiBuildEnv.combineGradle(
            gradleSignals,
            PiBuildEnv.GradleIdeFacts(
                pluginAvailable = true,
                projectDetected = true,
                projectCount = 2,
                rootProject = "demo",
                home = "/opt/gradle-8.14.4",
                userHome = "/home/u/.gradle",
                version = "8.14.4",
                jvmSpec = "#USE_PROJECT_JDK",
            ),
            emptyMap(),
            PiBuildEnv.SdkFacts("Oracle JDK 21", "21.0.1", "/opt/jdk-21"),
            null,
            false,
            "/home/u",
        )!!

        val tiers = PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot(maven = maven, gradle = gradle))
        assertEquals(listOf("maven", "gradle"), tiers.map { it.tier })
        val mavenLines = tiers[0].lines.joinToString("\n")
        assertTrue(mavenLines.contains("pom.xml"), mavenLines)
        assertTrue(mavenLines.contains("mvnw"), mavenLines)
        assertTrue(mavenLines.contains("3.9.9"), mavenLines)
        assertTrue(mavenLines.contains("/opt/apache-maven-3.9.9"), mavenLines)
        assertTrue(mavenLines.contains("Oracle JDK 21 (21.0.1)"), mavenLines)
        assertTrue(mavenLines.contains("local repository"), mavenLines)
        assertTrue(mavenLines.contains("4 projects"), mavenLines)
        val gradleLines = tiers[1].lines.joinToString("\n")
        assertTrue(gradleLines.contains("build.gradle.kts"), gradleLines)
        assertTrue(gradleLines.contains("gradlew"), gradleLines)
        assertTrue(gradleLines.contains("8.14.4"), gradleLines)
        assertTrue(gradleLines.contains("user home"), gradleLines)
        assertTrue(gradleLines.contains("2 projects"), gradleLines)

        val text = PiEnvSnapshot.render("2026-12-25T13:30:00Z", tiers, emptyList())
        assertTrue(text.contains("(tier: maven)"), text)
        assertTrue(text.contains("(tier: gradle)"), text)
        assertTrue(text.contains("Maven build environment"), text)
        assertTrue(text.contains("Gradle build environment"), text)

        assertTrue(PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot()).isEmpty())
        assertTrue(PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot(maven = null, gradle = gradle)).none { it.tier == "maven" })
    }

    @Test
    fun `diagnostics json carries every field and a null project count`() {
        val maven = PiBuildEnv.combineMaven(
            mavenSignals,
            PiBuildEnv.MavenIdeFacts(
                pluginAvailable = true,
                projectDetected = true,
                projectCount = 4,
                rootProject = "com.example:demo:1.0.0",
                home = "/opt/apache-maven-3.9.9",
                localRepo = "/home/u/.m2/repository",
                jreName = "#USE_PROJECT_JDK",
            ),
            emptyMap(),
            PiBuildEnv.SdkFacts("Oracle JDK 21", "21.0.1", "/opt/jdk-21"),
            null,
            null,
            false,
            "/home/u",
        )!!
        val json = PiBuildEnv.toJson(maven)
        assertEquals("maven", json["id"]!!.jsonPrimitive.content)
        assertEquals("Maven", json["name"]!!.jsonPrimitive.content)
        assertTrue(json["detected"]!!.jsonPrimitive.boolean)
        assertTrue(json["wrapper"]!!.jsonPrimitive.boolean)
        assertEquals("mvnw", json["wrapperPath"]!!.jsonPrimitive.content)
        assertEquals("3.9.9", json["version"]!!.jsonPrimitive.content)
        assertEquals("/opt/apache-maven-3.9.9", json["home"]!!.jsonPrimitive.content)
        assertEquals("Oracle JDK 21 (21.0.1)", json["jdk"]!!.jsonPrimitive.content)
        assertEquals("/opt/jdk-21", json["jdkHome"]!!.jsonPrimitive.content)
        assertEquals("/home/u/.m2/repository", json["localRepo"]!!.jsonPrimitive.content)
        assertEquals(4, json["projectCount"]!!.jsonPrimitive.intOrNull)
        assertFalse(json["degraded"]!!.jsonPrimitive.boolean)

        val noCount = PiBuildEnv.toJson(maven.copy(projectCount = null))
        assertEquals(JsonNull, noCount["projectCount"])

        val array = PiBuildEnv.diagnosticsJson(PiBuildEnv.BuildEnvSnapshot(maven = maven))
        assertEquals(1, array.size)
        assertEquals("maven", array[0].jsonObject["id"]!!.jsonPrimitive.content)
    }

    // ---------------------------------------------------------------------
    // Issue #41 phase 2: Python build environment
    // ---------------------------------------------------------------------

    @Test
    fun `python project scan detects markers and environment dirs`() {
        val uvRoot = tempDir()
        write(uvRoot, "pyproject.toml", "[project]\nname = \"demo\"\n[tool.uv]\n")
        write(uvRoot, "uv.lock", "version = 1\n")
        val uv = PiBuildEnv.scanProject(uvRoot)
        assertTrue(uv.python)
        assertTrue(uv.pythonUv)
        assertFalse(uv.pythonPoetry)
        assertTrue("pyproject.toml" in uv.pythonMarkers)
        assertTrue("uv.lock" in uv.pythonMarkers)

        val venvRoot = tempDir()
        write(venvRoot, "requirements.txt", "requests\n")
        write(venvRoot, ".venv/pyvenv.cfg", "home = /usr/bin\nversion = 3.12.3\nvirtualenv = 20.25.0\n")
        val venv = PiBuildEnv.scanProject(venvRoot)
        assertTrue(venv.python)
        assertEquals(".venv", venv.pythonVenvPath)
        assertEquals("3.12.3", venv.pythonVenvVersion)
        assertTrue(venv.pythonVirtualenv)
        assertFalse(venv.pythonUv)
        assertTrue("requirements.txt" in venv.pythonMarkers)

        val condaRoot = tempDir()
        write(condaRoot, "environment.yml", "name: demo\n")
        write(condaRoot, "conda-meta/history", "")
        val conda = PiBuildEnv.scanProject(condaRoot)
        assertTrue(conda.python)
        assertTrue(conda.pythonConda)
        assertEquals(".", conda.pythonCondaPath)
        assertTrue("environment.yml" in conda.pythonMarkers)

        val poetryRoot = tempDir()
        write(poetryRoot, "pyproject.toml", "[tool.poetry]\nname = \"demo\"\n")
        write(poetryRoot, "poetry.lock", "")
        val poetry = PiBuildEnv.scanProject(poetryRoot)
        assertTrue(poetry.pythonPoetry)
        assertFalse(poetry.pythonUv)
        assertTrue("poetry.lock" in poetry.pythonMarkers)

        val empty = PiBuildEnv.scanProject(tempDir())
        assertFalse(empty.python)
        assertTrue(empty.pythonMarkers.isEmpty())
        assertNull(empty.pythonVenvPath)
        assertNull(empty.pythonCondaPath)
    }

    @Test
    fun `pyvenv cfg yields version and creator markers`() {
        val venv = PiBuildEnv.parsePyvenvCfg(
            "home = /usr/bin\nversion = 3.12.3\nvirtualenv = 20.25.0\n",
        )
        assertEquals("3.12.3", venv.version)
        assertTrue(venv.virtualenv)
        assertFalse(venv.uv)

        val uv = PiBuildEnv.parsePyvenvCfg(
            "home = /usr/bin\nversion_info = 3.12.3.final.0\nuv = 0.11.3\n",
        )
        assertEquals("3.12.3", uv.version)
        assertTrue(uv.uv)
        assertFalse(uv.virtualenv)

        val empty = PiBuildEnv.parsePyvenvCfg(null)
        assertNull(empty.version)
        assertFalse(empty.virtualenv)
        assertFalse(empty.uv)
    }

    @Test
    fun `python combines ide interpreter with conda environment and probed tools`() {
        val root = tempDir()
        write(root, "pyproject.toml", "[project]\nname = \"demo\"\n")
        write(root, "environment.yml", "name: demo\n")
        val bin = tempDir()
        writeExecutable(bin, "uv")
        writeExecutable(bin, "poetry")
        val condaBin = tempDir()
        val condaFile = writeExecutable(condaBin, "conda")
        val envRoot = tempDir()
        writeExecutable(envRoot, "bin/python")
        writeExecutable(envRoot, "bin/pip")
        val env = mapOf(
            "PATH" to listOf(bin.absolutePath, condaBin.absolutePath).joinToString(File.pathSeparator),
            "CONDA_EXE" to condaFile.absolutePath,
        )
        val ide = PiBuildEnv.PythonIdeFacts(
            pluginAvailable = true,
            interpreter = File(envRoot, "bin/python").absolutePath,
            version = "3.11.8",
            projectDetected = true,
        )
        val probes = PiBuildEnv.PythonProbeSnapshot(
            versions = mapOf(
                PiBuildEnv.PIP to "24.0",
                PiBuildEnv.UV to "0.11.3",
                PiBuildEnv.POETRY to "1.8.3",
                PiBuildEnv.CONDA to "23.5.2",
            ),
        )
        val facts = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = ide,
            env = env,
            probes = probes,
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals("python", facts.id)
        assertEquals("Python", facts.name)
        assertTrue(facts.detected)
        assertTrue(facts.wrapper)
        assertEquals("conda", facts.wrapperPath)
        assertEquals(File(envRoot, "bin/python").absolutePath, facts.home)
        assertEquals("IDE Python interpreter", facts.homeSource)
        assertEquals("3.11.8", facts.version)
        assertEquals("IDE Python interpreter", facts.versionSource)
        assertEquals(envRoot.absolutePath, facts.gradleUserHome)
        assertEquals("conda 23.5.2", facts.jdk)
        assertEquals(condaFile.absolutePath, facts.jdkHome)
        assertTrue(facts.localRepo.contains("pip 24.0"), facts.localRepo)
        assertTrue(facts.localRepo.contains("uv 0.11.3"), facts.localRepo)
        assertTrue(facts.localRepo.contains("poetry 1.8.3"), facts.localRepo)
        assertTrue(facts.localRepo.contains("conda 23.5.2"), facts.localRepo)
        assertEquals("IDE Python model", facts.modelSource)
        assertFalse(facts.degraded)
        assertEquals("", facts.note)
    }

    @Test
    fun `python without the plugin degrades to project venv`() {
        val root = tempDir()
        write(root, "requirements.txt", "requests\n")
        write(root, ".venv/pyvenv.cfg", "version = 3.12.3\n")
        val interpreter = writeExecutable(root, ".venv/bin/python")
        writeExecutable(root, ".venv/bin/pip")
        val facts = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = PiBuildEnv.PythonIdeFacts(pluginAvailable = false),
            env = emptyMap(),
            probes = PiBuildEnv.PythonProbeSnapshot(versions = mapOf(PiBuildEnv.PIP to "24.0")),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertTrue(facts.detected)
        assertTrue(facts.degraded)
        assertEquals(interpreter.absolutePath, facts.home)
        assertEquals("project files", facts.modelSource)
        assertEquals("venv", facts.wrapperPath)
        assertTrue(facts.wrapper)
        assertEquals("3.12.3", facts.version)
        assertEquals("pyvenv.cfg", facts.versionSource)
        assertTrue(normalized(facts.gradleUserHome).endsWith("/.venv"), facts.gradleUserHome)
        assertTrue(facts.homeSource.contains(".venv"), facts.homeSource)
        assertTrue(facts.note.contains("Python plugin unavailable"), facts.note)
        assertTrue(facts.localRepo.contains("pip 24.0"), facts.localRepo)
    }

    @Test
    fun `python environment priority follows virtual env then conda then project venv`() {
        val root = tempDir()
        write(root, "pyproject.toml", "[project]\nname = \"demo\"\n")
        write(root, ".venv/pyvenv.cfg", "version = 3.12.3\n")
        writeExecutable(root, ".venv/bin/python")
        val virtual = tempDir()
        val venvPython = writeExecutable(virtual, "bin/python")
        val condaPrefix = tempDir()
        writeExecutable(condaPrefix, "bin/python")

        val withVenv = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = null,
            env = mapOf("VIRTUAL_ENV" to virtual.absolutePath, "CONDA_PREFIX" to condaPrefix.absolutePath),
            probes = PiBuildEnv.PythonProbeSnapshot(),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals(venvPython.absolutePath, withVenv.home)
        assertEquals("VIRTUAL_ENV", withVenv.homeSource)

        val withConda = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = null,
            env = mapOf("CONDA_PREFIX" to condaPrefix.absolutePath),
            probes = PiBuildEnv.PythonProbeSnapshot(versions = mapOf(PiBuildEnv.CONDA to "23.5.2")),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals("conda", withConda.wrapperPath)
        assertEquals("CONDA_PREFIX", withConda.homeSource)
        assertEquals(File(condaPrefix, "bin/python").absolutePath, withConda.home)

        val projectOnly = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = null,
            env = emptyMap(),
            probes = PiBuildEnv.PythonProbeSnapshot(),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals("venv", projectOnly.wrapperPath)
        assertEquals("3.12.3", projectOnly.version)
        assertTrue(projectOnly.homeSource.contains(".venv"), projectOnly.homeSource)
    }

    @Test
    fun `python managers derive from uv poetry and conda project files`() {
        val bin = tempDir()
        val uvFile = writeExecutable(bin, "uv")
        val poetryFile = writeExecutable(bin, "poetry")
        val condaFile = writeExecutable(bin, "conda")
        val env = mapOf("PATH" to bin.absolutePath)
        val home = tempDir().absolutePath
        val probes = PiBuildEnv.PythonProbeSnapshot(
            versions = mapOf(
                PiBuildEnv.UV to "0.11.3",
                PiBuildEnv.POETRY to "1.8.3",
                PiBuildEnv.CONDA to "23.5.2",
            ),
        )

        val uvRoot = tempDir()
        write(uvRoot, "pyproject.toml", "[tool.uv]\n")
        write(uvRoot, "uv.lock", "")
        write(uvRoot, ".venv/pyvenv.cfg", "version = 3.12.3\n")
        writeExecutable(uvRoot, ".venv/bin/python")
        val uv = PiBuildEnv.combinePython(
            PiBuildEnv.scanProject(uvRoot),
            PiBuildEnv.PythonIdeFacts(pluginAvailable = true, projectDetected = false),
            env,
            probes,
            home,
            isWindows = false,
        )!!
        assertEquals("uv", uv.wrapperPath)
        assertEquals("uv 0.11.3", uv.jdk)
        assertEquals(uvFile.absolutePath, uv.jdkHome)

        val poetryRoot = tempDir()
        write(poetryRoot, "pyproject.toml", "[tool.poetry]\nname = \"demo\"\n")
        write(poetryRoot, "poetry.lock", "")
        write(poetryRoot, "venv/pyvenv.cfg", "version = 3.11.8\n")
        writeExecutable(poetryRoot, "venv/bin/python")
        val poetry = PiBuildEnv.combinePython(
            PiBuildEnv.scanProject(poetryRoot),
            PiBuildEnv.PythonIdeFacts(pluginAvailable = true, projectDetected = false),
            env,
            probes,
            home,
            isWindows = false,
        )!!
        assertEquals("poetry", poetry.wrapperPath)
        assertEquals("poetry 1.8.3", poetry.jdk)
        assertEquals(poetryFile.absolutePath, poetry.jdkHome)

        val condaRoot = tempDir()
        write(condaRoot, "environment.yml", "name: demo\n")
        val conda = PiBuildEnv.combinePython(
            PiBuildEnv.scanProject(condaRoot),
            PiBuildEnv.PythonIdeFacts(pluginAvailable = true, projectDetected = false),
            env,
            probes,
            home,
            isWindows = false,
        )!!
        assertEquals("conda", conda.wrapperPath)
        assertEquals("conda 23.5.2", conda.jdk)
        assertEquals(condaFile.absolutePath, conda.jdkHome)
    }

    @Test
    fun `python falls back to PATH interpreter when the project has no venv`() {
        val root = tempDir()
        write(root, "requirements.txt", "")
        val bin = tempDir()
        val py = writeExecutable(bin, "python3.12")
        val facts = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = null,
            env = mapOf("PATH" to bin.absolutePath),
            probes = PiBuildEnv.PythonProbeSnapshot(),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals(py.absolutePath, facts.home)
        assertEquals("PATH", facts.homeSource)
        assertEquals("system", facts.wrapperPath)
        assertFalse(facts.wrapper)
        assertEquals("3.12", facts.version)
        assertEquals("interpreter path", facts.versionSource)
    }

    @Test
    fun `python is absent without markers or ide interpreter`() {
        assertNull(
            PiBuildEnv.combinePython(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.PythonIdeFacts(pluginAvailable = false),
                emptyMap(),
                PiBuildEnv.PythonProbeSnapshot(),
                "/home/u",
            ),
        )
        assertNull(
            PiBuildEnv.combinePython(
                PiBuildEnv.ProjectSignals(),
                PiBuildEnv.PythonIdeFacts(pluginAvailable = true, projectDetected = false),
                emptyMap(),
                PiBuildEnv.PythonProbeSnapshot(),
                "/home/u",
            ),
        )
    }

    @Test
    fun `python probe versions parse and tool executables resolve`() {
        assertEquals("3.12.3", PiBuildEnv.parseProbeVersion(PiBuildEnv.PYTHON, "Python 3.12.3"))
        assertEquals("24.0", PiBuildEnv.parseProbeVersion(PiBuildEnv.PIP, "pip 24.0 from /x (python 3.12)"))
        assertEquals("0.11.3", PiBuildEnv.parseProbeVersion(PiBuildEnv.UV, "uv 0.11.3 (abc)"))
        assertEquals("1.8.3", PiBuildEnv.parseProbeVersion(PiBuildEnv.POETRY, "Poetry (version 1.8.3)"))
        assertEquals("23.5.2", PiBuildEnv.parseProbeVersion(PiBuildEnv.CONDA, "conda 23.5.2"))
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.PYTHON, "garbage"))
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.PIP, ""))

        val winEnv = tempDir()
        val winPy = writeExecutable(winEnv, "Scripts/python.exe")
        val winPip = writeExecutable(winEnv, "Scripts/pip.exe")
        val isolatedHome = tempDir().absolutePath
        assertEquals(
            winPy.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PYTHON, winEnv.absolutePath, emptyMap(), isWindows = true, homeDir = isolatedHome),
        )
        assertEquals(
            winPip.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PIP, winEnv.absolutePath, emptyMap(), isWindows = true, homeDir = isolatedHome),
        )

        val bin = tempDir()
        val uv = writeExecutable(bin, "uv")
        val poetry = writeExecutable(bin, "poetry")
        val conda = writeExecutable(bin, "conda")
        val env = mapOf("PATH" to bin.absolutePath)
        assertEquals(uv.absolutePath, PiBuildEnv.probeExecutable(PiBuildEnv.UV, null, env, isWindows = false, homeDir = isolatedHome))
        assertEquals(poetry.absolutePath, PiBuildEnv.probeExecutable(PiBuildEnv.POETRY, null, env, isWindows = false, homeDir = isolatedHome))
        assertEquals(conda.absolutePath, PiBuildEnv.probeExecutable(PiBuildEnv.CONDA, null, env, isWindows = false, homeDir = isolatedHome))
        assertNull(PiBuildEnv.probeExecutable(PiBuildEnv.PYTHON, null, emptyMap(), isWindows = false, homeDir = isolatedHome))

        assertEquals(listOf("/x/python", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.PYTHON, "/x/python"))
        assertEquals(listOf("/x/uv", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.UV, "/x/uv"))
        assertEquals(listOf("/x/pip", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.PIP, "/x/pip"))

        var captured: List<String> = emptyList()
        val probed = PiBuildEnv.probeVersion(
            PiBuildEnv.PYTHON,
            "/fake/python",
            runner = { pb, _ ->
                captured = pb.command()
                CliResult(0, "Python 3.12.3\n", "")
            },
        )
        assertEquals("3.12.3", probed)
        assertTrue(captured.any { it == "--version" }, captured.toString())

        val failed = PiBuildEnv.probeVersion(
            PiBuildEnv.PIP,
            "/fake/pip",
            runner = { _, _ -> CliResult(1, "", "boom") },
        )
        assertNull(failed)

        var prepend: String? = null
        assertEquals(
            "24.0",
            PiBuildEnv.probeVersion(
                PiBuildEnv.PIP,
                "/fake/pip",
                prependPath = "/proj/.venv/bin",
                runner = { pb, _ ->
                    prepend = pb.environment()["PATH"]?.split(File.pathSeparator)?.firstOrNull()
                    CliResult(0, "pip 24.0 from /proj/.venv/bin/pip", "")
                },
            ),
        )
        assertEquals("/proj/.venv/bin", prepend)
    }

    @Test
    fun `python executable resolution never breaks maven or gradle probe paths`() {
        val isolatedHome = tempDir().absolutePath
        val envBin = tempDir()
        writeExecutable(envBin, "mvn")
        writeExecutable(envBin, "gradle")
        assertEquals(
            File(envBin, "mvn").absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, null, mapOf("PATH" to envBin.absolutePath), false, isolatedHome),
        )
        assertEquals(
            File(envBin, "gradle").absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.GRADLE, null, mapOf("PATH" to envBin.absolutePath), false, isolatedHome),
        )

        val mavenHome = tempDir()
        writeExecutable(mavenHome, "bin/mvn.cmd")
        assertEquals(
            File(mavenHome, "bin/mvn.cmd").absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.MAVEN, mavenHome.absolutePath, emptyMap(), true, isolatedHome),
        )

        val venv = tempDir()
        val winPy = writeExecutable(venv, "Scripts/python.exe")
        val winPip = writeExecutable(venv, "Scripts/pip.exe")
        assertEquals(
            winPy.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PYTHON, venv.absolutePath, emptyMap(), true, isolatedHome),
        )
        assertEquals(
            winPip.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PIP, venv.absolutePath, emptyMap(), true, isolatedHome),
        )

        val condaRoot = tempDir()
        val condaExe = writeExecutable(condaRoot, "condabin/conda.bat")
        assertEquals(
            condaExe.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.CONDA, condaRoot.absolutePath, emptyMap(), true, isolatedHome),
        )
    }

    @Test
    fun `python snapshot tiers render and diagnostics json stays compatible`() {
        val root = tempDir()
        write(root, "requirements.txt", "")
        write(root, ".venv/pyvenv.cfg", "version = 3.12.3\n")
        writeExecutable(root, ".venv/bin/python")
        writeExecutable(root, ".venv/bin/pip")
        val python = PiBuildEnv.combinePython(
            signals = PiBuildEnv.scanProject(root),
            ide = PiBuildEnv.PythonIdeFacts(pluginAvailable = false),
            env = emptyMap(),
            probes = PiBuildEnv.PythonProbeSnapshot(versions = mapOf(PiBuildEnv.PIP to "24.0")),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        val tiers = PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot(python = python))
        assertEquals(listOf("python"), tiers.map { it.tier })
        assertEquals("Python build environment", tiers[0].title)
        val lines = tiers[0].lines.joinToString("\n")
        assertTrue(lines.contains("Project files: requirements.txt"), lines)
        assertTrue(lines.contains("Python environment: venv"), lines)
        assertTrue(lines.contains("Python environment path:"), lines)
        assertTrue(lines.contains("Python interpreter:"), lines)
        assertTrue(lines.contains("Python version: 3.12.3 (from pyvenv.cfg)"), lines)
        assertTrue(lines.contains("Python environment manager: venv"), lines)
        assertTrue(lines.contains("Python tools: pip 24.0"), lines)
        assertTrue(lines.contains("Python project model:"), lines)
        assertTrue(lines.contains("Note: Python plugin unavailable"), lines)

        val text = PiEnvSnapshot.render("2026-12-25T15:30:00Z", tiers, emptyList())
        assertTrue(text.contains("(tier: python)"), text)
        assertTrue(text.contains("Python build environment"), text)

        assertTrue(PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot()).isEmpty())

        val json = PiBuildEnv.toJson(python)
        assertEquals("python", json["id"]!!.jsonPrimitive.content)
        assertEquals("Python", json["name"]!!.jsonPrimitive.content)
        assertEquals("venv", json["wrapperPath"]!!.jsonPrimitive.content)
        assertEquals("3.12.3", json["version"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, json["projectCount"])
        assertTrue(json["degraded"]!!.jsonPrimitive.boolean)

        val array = PiBuildEnv.diagnosticsJson(PiBuildEnv.BuildEnvSnapshot(python = python))
        assertEquals(1, array.size)
        assertEquals("python", array[0].jsonObject["id"]!!.jsonPrimitive.content)
    }

    @Test
    fun `webstorm project scan detects package managers typescript and build tools`() {
        val root = tempDir()
        write(root, "package.json", """{"name":"demo","packageManager":"pnpm@10.4.0"}""")
        write(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n")
        write(root, "tsconfig.json", "{}")
        write(root, "vite.config.ts", "export default {}")
        write(root, "node_modules/typescript/package.json", """{"name":"typescript","version":"5.7.3"}""")
        write(root, "node_modules/vite/package.json", """{"name":"vite","version":"6.0.5"}""")
        writeExecutable(root, "node_modules/.bin/pnpm")
        writeExecutable(root, "node_modules/.bin/tsc")
        val signals = PiBuildEnv.scanProject(root)
        assertTrue(signals.webstorm)
        assertEquals("pnpm", signals.webManager)
        assertEquals("pnpm-lock.yaml", signals.webLock)
        assertEquals("10.4.0", signals.webDeclaredManagerVersion)
        assertTrue(signals.webTypeScript)
        assertEquals("5.7.3", signals.webTypeScriptVersion)
        assertEquals("6.0.5", signals.webBuildVersions["vite"])
        assertTrue("tsconfig.json" in signals.webConfigs)
        assertTrue("vite.config.ts" in signals.webConfigs)
        assertTrue("package.json" in signals.markers)
        assertFalse(signals.maven)
        assertFalse(signals.gradle)
        assertFalse(signals.python)

        for ((lock, expected) in listOf(
            "package-lock.json" to "npm",
            "yarn.lock" to "yarn",
            "bun.lock" to "bun",
            "bun.lockb" to "bun",
        )) {
            val single = tempDir()
            write(single, "package.json", "{}")
            write(single, lock, "")
            assertEquals(expected, PiBuildEnv.scanProject(single).webManager, lock)
        }

        val empty = tempDir()
        val blank = PiBuildEnv.scanProject(empty)
        assertFalse(blank.webstorm)
        assertEquals("", blank.webManager)
        assertTrue(blank.webConfigs.isEmpty())
    }

    @Test
    fun `webstorm combines ide model package manager typescript and build tools`() {
        val root = tempDir()
        write(root, "package.json", """{"name":"demo","devDependencies":{"next":"15.1.0"}}""")
        write(root, "pnpm-lock.yaml", "")
        write(root, "tsconfig.json", "{}")
        write(root, "next.config.mjs", "")
        write(root, "node_modules/typescript/package.json", """{"version":"5.7.3"}""")
        write(root, "node_modules/next/package.json", """{"version":"15.1.2"}""")
        writeExecutable(root, "node_modules/.bin/pnpm")
        val pnpmBin = writeExecutable(root, "node_modules/.bin/pnpm")
        val tscBin = writeExecutable(root, "node_modules/.bin/tsc")
        val ide = PiBuildEnv.WebIdeFacts(
            pluginAvailable = true,
            projectDetected = true,
            manager = "pnpm",
            managerPath = pnpmBin.absolutePath,
            managerVersion = "10.4.0",
            nodeInterpreter = "/opt/node/bin/node",
            viteConfigured = false,
            webpackConfigured = false,
        )
        val probes = PiBuildEnv.WebProbeSnapshot(versions = mapOf(PiBuildEnv.PNPM to "10.4.0"))
        val facts = PiBuildEnv.combineWebstorm(
            signals = PiBuildEnv.scanProject(root),
            ide = ide,
            env = emptyMap(),
            probes = probes,
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals("webstorm", facts.id)
        assertEquals("WebStorm", facts.name)
        assertEquals("pnpm", facts.wrapperPath)
        assertTrue(facts.wrapper)
        assertEquals("pnpm-lock.yaml", facts.wrapperVersion)
        assertEquals(pnpmBin.absolutePath, facts.home)
        assertEquals("IDE JS/TS model", facts.homeSource)
        assertEquals("10.4.0", facts.version)
        assertEquals("IDE JS/TS model", facts.versionSource)
        assertTrue(facts.jdk.contains("typescript 5.7.3"), facts.jdk)
        assertEquals(tscBin.absolutePath, facts.jdkHome)
        assertTrue(facts.localRepo.contains("next 15.1.2"), facts.localRepo)
        assertTrue(facts.gradleUserHome.contains("tsconfig.json"), facts.gradleUserHome)
        assertTrue(facts.gradleUserHome.contains("next.config.mjs"), facts.gradleUserHome)
        assertEquals("IDE JS/TS model", facts.modelSource)
        assertFalse(facts.degraded)
        assertEquals("", facts.note)
    }

    @Test
    fun `webstorm without the js plugin degrades to lockfile package json and probe`() {
        val root = tempDir()
        write(root, "package.json", """{"name":"demo","dependencies":{"vite":"^5.4.0","webpack":"^5.95.0","typescript":"^5.7.0"}}""")
        write(root, "yarn.lock", "")
        write(root, "vite.config.js", "")
        write(root, "webpack.config.js", "")
        writeExecutable(root, "node_modules/.bin/yarn")
        val yarnBin = File(root, "node_modules/.bin/yarn").absolutePath
        val signals = PiBuildEnv.scanProject(root)
        assertTrue(signals.webDeclaredBuildVersions.containsKey(PiBuildEnv.TYPESCRIPT), "signals=$signals")
        val facts = PiBuildEnv.combineWebstorm(
            signals = signals,
            ide = PiBuildEnv.WebIdeFacts(pluginAvailable = false),
            env = emptyMap(),
            probes = PiBuildEnv.WebProbeSnapshot(versions = mapOf(PiBuildEnv.YARN to "1.22.22")),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertTrue(facts.jdk.contains("typescript"), "jdk=${facts.jdk}, signals=$signals")
        assertEquals("yarn", facts.wrapperPath)
        assertEquals("yarn.lock", facts.wrapperVersion)
        assertEquals(yarnBin, facts.home)
        assertEquals("project lockfile", facts.homeSource)
        assertEquals("1.22.22", facts.version)
        assertEquals("yarn --version", facts.versionSource)
        assertTrue(facts.jdk.contains("typescript"), facts.jdk)
        assertTrue(facts.jdkHome.isEmpty(), "no tsc executable exists in this fixture: ${facts.jdkHome}")
        assertTrue(facts.localRepo.contains("vite ^5.4.0"), facts.localRepo)
        assertTrue(facts.localRepo.contains("webpack ^5.95.0"), facts.localRepo)
        assertEquals("project files", facts.modelSource)
        assertTrue(facts.degraded)
        assertTrue(facts.note.contains("JS/TS plugin unavailable"), facts.note)
    }

    @Test
    fun `webstorm ide model overrides lockfile and probing marks pending versions`() {
        val root = tempDir()
        write(root, "package.json", "{}")
        write(root, "package-lock.json", "")
        val npmBin = writeExecutable(root, "node_modules/.bin/npm").absolutePath
        val tscBin = writeExecutable(root, "node_modules/.bin/tsc").absolutePath
        val facts = PiBuildEnv.combineWebstorm(
            signals = PiBuildEnv.scanProject(root),
            ide = PiBuildEnv.WebIdeFacts(
                pluginAvailable = true,
                projectDetected = true,
                manager = "bun",
                managerPath = npmBin,
                managerVersion = "1.2.0",
                failed = true,
            ),
            env = emptyMap(),
            probes = PiBuildEnv.WebProbeSnapshot(
                versions = mapOf(PiBuildEnv.TYPESCRIPT to "5.8.2"),
                pending = setOf(PiBuildEnv.NPM),
            ),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        assertEquals("bun", facts.wrapperPath)
        assertEquals("1.2.0", facts.version)
        assertTrue(facts.degraded)
        assertTrue(facts.note.contains("IDE model read failed"), facts.note)
        assertTrue(facts.jdk.contains("typescript 5.8.2"), facts.jdk)
        assertEquals(tscBin, facts.jdkHome)
        assertFalse(facts.probing)
    }

    @Test
    fun `webstorm probe parser accepts npm pnpm yarn bun and tsc output`() {
        assertEquals("10.4.0", PiBuildEnv.parseProbeVersion(PiBuildEnv.PNPM, "10.4.0"))
        assertEquals("1.22.22", PiBuildEnv.parseProbeVersion(PiBuildEnv.YARN, "1.22.22"))
        assertEquals("10.9.0", PiBuildEnv.parseProbeVersion(PiBuildEnv.NPM, "10.9.0"))
        assertEquals("1.2.3", PiBuildEnv.parseProbeVersion(PiBuildEnv.BUN, "1.2.3"))
        assertEquals("5.7.3", PiBuildEnv.parseProbeVersion(PiBuildEnv.TYPESCRIPT, "Version 5.7.3"))
        assertNull(PiBuildEnv.parseProbeVersion(PiBuildEnv.PNPM, "not a version\n"))
        assertEquals(listOf("pnpm", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.PNPM, "pnpm"))
        assertEquals(listOf("tsc", "--version"), PiBuildEnv.probeArgs(PiBuildEnv.TYPESCRIPT, "tsc"))

        val envBin = tempDir()
        val pnpm = writeExecutable(envBin, "pnpm.cmd")
        assertEquals(
            pnpm.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PNPM, null, mapOf("PATH" to envBin.absolutePath), true),
        )
        val isolatedHome = tempDir().absolutePath
        assertEquals(
            pnpm.absolutePath,
            PiBuildEnv.probeExecutable(PiBuildEnv.PNPM, null, mapOf("PATH" to envBin.absolutePath), true, isolatedHome),
        )
    }

    @Test
    fun `webstorm is absent without markers and its tier keeps existing order`() {
        assertNull(
            PiBuildEnv.combineWebstorm(
                signals = PiBuildEnv.scanProject(tempDir()),
                ide = PiBuildEnv.WebIdeFacts(),
                env = emptyMap(),
                probes = PiBuildEnv.WebProbeSnapshot(),
                homeDir = tempDir().absolutePath,
                isWindows = false,
            ),
        )
        val root = tempDir()
        write(root, "package.json", "{}")
        write(root, "tsconfig.json", "{}")
        writeExecutable(root, "node_modules/.bin/npm")
        val webstorm = PiBuildEnv.combineWebstorm(
            signals = PiBuildEnv.scanProject(root),
            ide = PiBuildEnv.WebIdeFacts(),
            env = emptyMap(),
            probes = PiBuildEnv.WebProbeSnapshot(versions = mapOf(PiBuildEnv.NPM to "10.9.0")),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        val maven = PiBuildEnv.combineMaven(
            signals = mavenSignals,
            ide = null,
            env = emptyMap(),
            projectSdk = null,
            settingsXml = null,
            probeVersion = null,
            probing = false,
            homeDir = tempDir().absolutePath,
        )!!
        val python = PiBuildEnv.combinePython(
            signals = PiBuildEnv.ProjectSignals(python = true, pythonMarkers = listOf("requirements.txt")),
            ide = null,
            env = emptyMap(),
            probes = PiBuildEnv.PythonProbeSnapshot(),
            homeDir = tempDir().absolutePath,
            isWindows = false,
        )!!
        val tiers = PiBuildEnv.tiers(PiBuildEnv.BuildEnvSnapshot(maven = maven, python = python, webstorm = webstorm))
        assertEquals(listOf("maven", "python", "webstorm"), tiers.map { it.tier })
        assertEquals("WebStorm build environment", tiers[2].title)
        val lines = tiers[2].lines.joinToString("\n")
        assertTrue(lines.contains("WebStorm package manager: npm"), lines)
        assertTrue(lines.contains("WebStorm version: 10.9.0"), lines)
        assertTrue(lines.contains("TypeScript:"), lines)
        assertTrue(lines.contains("WebStorm build tools:"), lines)
        assertTrue(lines.contains("WebStorm project model:"), lines)
        val text = PiEnvSnapshot.render("2026-12-26T00:00:00Z", tiers, emptyList())
        assertTrue(text.contains("(tier: webstorm)"), text)

        val json = PiBuildEnv.toJson(webstorm)
        assertEquals("webstorm", json["id"]!!.jsonPrimitive.content)
        assertEquals("WebStorm", json["name"]!!.jsonPrimitive.content)
        assertEquals(JsonNull, json["projectCount"])
        val array = PiBuildEnv.diagnosticsJson(
            PiBuildEnv.BuildEnvSnapshot(maven = maven, python = python, webstorm = webstorm),
        )
        assertEquals(listOf("maven", "python", "webstorm"), array.map { it.jsonObject["id"]!!.jsonPrimitive.content })
    }
}
