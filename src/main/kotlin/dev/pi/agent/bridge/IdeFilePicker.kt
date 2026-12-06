package dev.pi.agent.bridge

import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.project.Project
import com.intellij.openapi.vfs.VirtualFile
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.nio.file.Files
import java.nio.file.Path
import java.util.Base64
import java.util.Locale

/**
 * 加号菜单的「添加文件/图片」：IDEA 原生文件选择器。
 *
 * **为什么必须走 IDE 侧**：网页里的 `<input type="file">` 只给得出文件名，
 * 拿不到绝对路径——Chromium 出于安全不把路径暴露给渲染进程（仓库里
 * `IdeFileDrop.kt` 的注释记着同一件事，那正是拖拽通道要另开一条 IDE 侧
 * 路径的原因）。而「非图片 → 文件引用」要的正是磁盘上的真实路径：
 * 引用要能被 agent 读到、也能被 agent 改。
 *
 * 一次可以选多个文件：图片进附件，其它进 `@路径` 引用（与拖拽通道同义）。
 */
object IdeFilePicker {

    /**
     * 超过这个大小就不把内容读进内存——大视频不该被 base64 搬一遍。
     *
     * 8MB 是顺着既有的 16MB 桥接请求上限挑的：base64 会把体积放大到
     * 约 4/3，8MB 的原图约合 10.7MB，仍在上限内。
     */
    const val MAX_INLINE_BYTES: Long = 8L * 1024 * 1024

    /** 对话框最多等多久：用户可能对着选择器发呆，但不会超过这个数。 */
    private const val PICK_TIMEOUT_MINUTES: Long = 10

    /**
     * 打开文件选择器，返回用户选中的文件描述。
     *
     * 对话框必须在 EDT 上跑（模态），而桥接的 handler 在 IO 线程上，
     * 所以这里用 [CompletableDeferred] 把结果搬回调用线程——与
     * `BridgeService.sessionsExportHtml` 的存盘对话框同一套写法。
     */
    suspend fun pick(project: Project): JsonObject {
        val descriptor = FileChooserDescriptor(
            /* chooseFiles = */ true,
            /* chooseFolders = */ false,
            /* chooseJars = */ false,
            /* chooseJarContents = */ false,
            /* chooseMultiple = */ true,
            /* chooseFilesAsFiles = */ false,
        ).withTitle("Choose Files")

        val chosen = CompletableDeferred<Array<VirtualFile>>()
        ApplicationManager.getApplication().invokeLater {
            try {
                chosen.complete(FileChooser.chooseFiles(descriptor, project, null))
            } catch (e: Throwable) {
                chosen.completeExceptionally(e)
            }
        }
        val files = withTimeoutOrNull(PICK_TIMEOUT_MINUTES * 60 * 1000) {
            runCatching { chosen.await() }.getOrNull()
        } ?: emptyArray()
        return buildJsonObject {
            put("files", describeAll(files))
        }
    }

    /** 把选中的文件转成 JSON 数组（每个文件一项）。 */
    fun describeAll(files: Array<VirtualFile>): JsonArray = buildJsonArray {
        files.forEach { file ->
            val size = runCatching { file.length }.getOrDefault(0L)
            add(describe(file.path, file.name, size).toJson())
        }
    }

    /**
     * 单个文件的描述（纯函数：路径 + 名字 + 大小，不碰 IDE 运行时）。
     *
     * `mimeType` 先问操作系统（[probeMimeType]），它认不出时再按扩展名兜底
     * （[IMAGE_MIME_BY_EXTENSION]）——Windows 认不出 heic，没有兜底它就会被
     * 当成普通文件变成引用，而不是图片附件。
     *
     * `image` 说「这是图片」——由**操作系统 + 扩展名**说了算（浏览器通道
     * 那份判定走的是浏览器给的 MIME，两条通道各认各的源头）。
     *
     * `data` 只在图片且装得下时给出：pi 的协议只吃 image block，
     * 图片必须以 base64 进消息（`store.ts` 的 `images` 数组）。
     */
    fun describe(path: String, name: String, size: Long): PickedFile {
        val mimeType = mimeTypeOf(path, name)
        val image = isImageMime(mimeType)
        val data = if (image && size in 1..MAX_INLINE_BYTES) {
            runCatching { Files.readAllBytes(Path.of(path)) }.getOrNull()
                ?.let { Base64.getEncoder().encodeToString(it) }
        } else {
            null
        }
        return PickedFile(
            path = path,
            name = name,
            mimeType = mimeType,
            size = size,
            image = image,
            data = data,
        )
    }

    /**
     * 文件的 MIME 类型；系统认不出时按扩展名兜底，再认不出就是空串。
     *
     * 纯函数：路径 → 判定，测试里不需要 IDE 运行时。
     */
    fun mimeTypeOf(path: String, name: String): String {
        val probed = probeMimeType(Path.of(path))
        if (probed.isNotEmpty()) return probed
        return IMAGE_MIME_BY_EXTENSION[extensionOf(name)] ?: ""
    }

    /**
     * 文件的 MIME 类型；系统认不出时留空串。
     *
     * 纯函数：路径 → 判定，测试里不需要 IDE 运行时。
     */
    fun probeMimeType(path: Path): String =
        runCatching { Files.probeContentType(path) }.getOrNull().orEmpty()

    /** MIME 是不是图片。空的 MIME 不算——那是「认不出」。 */
    fun isImageMime(mimeType: String): Boolean =
        mimeType.trim().lowercase(Locale.ROOT).startsWith("image/")

    /**
     * 操作系统认不出、但确实是图片的扩展名 → MIME。
     *
     * 只收「确实是图片」的那些：认错了会让 pi 收到一个装不下的 image block。
     */
    val IMAGE_MIME_BY_EXTENSION: Map<String, String> = mapOf(
        "png" to "image/png",
        "jpg" to "image/jpeg",
        "jpeg" to "image/jpeg",
        "gif" to "image/gif",
        "webp" to "image/webp",
        "bmp" to "image/bmp",
        "svg" to "image/svg+xml",
        "ico" to "image/x-icon",
        "tif" to "image/tiff",
        "tiff" to "image/tiff",
        "heic" to "image/heic",
        "heif" to "image/heif",
        "avif" to "image/avif",
    )

    /** 小写扩展名（不带点）；没有扩展名就是空串。 */
    fun extensionOf(name: String): String {
        val dot = name.lastIndexOf('.')
        if (dot < 0 || dot == name.length - 1) return ""
        return name.substring(dot + 1).lowercase(Locale.ROOT)
    }

    /** 一个被选中的文件（与 web/src/store/types.ts 的 `PickedFile` 一一对应）。 */
    data class PickedFile(
        /** 磁盘上的绝对路径——引用要指向它。 */
        val path: String,
        /** 文件名（给 chip 显示）。 */
        val name: String,
        /** 操作系统的 MIME；空串表示认不出。 */
        val mimeType: String,
        /** 字节数。 */
        val size: Long,
        /** 是不是图片（操作系统判定）。 */
        val image: Boolean,
        /** 图片的 base64 内容（不带 `data:` 前缀）；非图片为 null。 */
        val data: String?,
    )

    /** 桥接的 JSON 形状——字段名与 web 侧 `PickedFile` 严格一致（宪法 I）。 */
    private fun PickedFile.toJson(): JsonObject = buildJsonObject {
        put("path", path)
        put("name", name)
        put("mimeType", mimeType)
        put("size", size)
        put("image", image)
        if (data != null) put("data", data)
    }
}
