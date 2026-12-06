package dev.pi.agent.bridge

import java.nio.file.Files
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * 031: the file picker's judgement, without the IDE.
 *
 * The dialog itself needs a real application (manual test), but the rules it
 * feeds are plain functions: which file counts as an image, which one is too
 * big to carry, and what the composer gets to see.
 */
class IdeFilePickerTest {

    /** A one-pixel PNG — the smallest thing that is really an image. */
    private val pngBytes: ByteArray = byteArrayOf(
        0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4.toByte(),
        0x89.toByte(), 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41, 0x54,
        0x78, 0x9C.toByte(), 0x63, 0x00, 0x01, 0x00, 0x00, 0x05,
        0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4.toByte(), 0x00, 0x00,
        0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE.toByte(), 0x42, 0x60, 0x82.toByte(),
    )

    @Test
    fun `a png is an image and comes with its bytes`() {
        val file = Files.createTempFile("pi-pick-", ".png")
        Files.write(file, pngBytes)
        try {
            val picked = IdeFilePicker.describe(file.toString(), "shot.png", pngBytes.size.toLong())
            assertTrue(picked.image, "a png is an image")
            assertEquals("image/png", picked.mimeType)
            assertNotNull(picked.data, "an image carries its bytes")
            assertEquals(pngBytes.size.toLong(), picked.size)
            assertEquals("shot.png", picked.name)
        } finally {
            Files.deleteIfExists(file)
        }
    }

    @Test
    fun `a text file is not an image and carries no bytes`() {
        val file = Files.createTempFile("pi-pick-", ".txt")
        Files.write(file, "hello".toByteArray())
        try {
            val picked = IdeFilePicker.describe(file.toString(), "notes.txt", 5L)
            assertFalse(picked.image, "a text file is not an image")
            assertNull(picked.data, "a non-image carries no bytes")
        } finally {
            Files.deleteIfExists(file)
        }
    }

    @Test
    fun `an image bigger than the inline cap carries no bytes`() {
        val file = Files.createTempFile("pi-pick-", ".png")
        Files.write(file, pngBytes)
        try {
            val picked = IdeFilePicker.describe(
                file.toString(),
                "shot.png",
                IdeFilePicker.MAX_INLINE_BYTES + 1,
            )
            assertTrue(picked.image, "it is still an image")
            assertNull(picked.data, "but too big to be carried along")
        } finally {
            Files.deleteIfExists(file)
        }
    }

    @Test
    fun `an empty file carries no bytes even when it is an image`() {
        val file = Files.createTempFile("pi-pick-", ".png")
        try {
            val picked = IdeFilePicker.describe(file.toString(), "empty.png", 0L)
            assertNull(picked.data, "an empty file has nothing to carry")
        } finally {
            Files.deleteIfExists(file)
        }
    }

    @Test
    fun `the extension is the fallback when the OS does not know the type`() {
        // Windows does not know heic — without the fallback it would be
        // handed to the agent as a text file instead of an image.
        assertEquals("image/heic", IdeFilePicker.mimeTypeOf("C:\\nowhere\\clip.heic", "clip.heic"))
        assertEquals("image/avif", IdeFilePicker.mimeTypeOf("C:\\nowhere\\clip.avif", "clip.avif"))
        assertEquals("", IdeFilePicker.mimeTypeOf("C:\\nowhere\\notes.unknownext", "notes.unknownext"))
    }

    @Test
    fun `only real image extensions are in the fallback table`() {
        for (mime in IdeFilePicker.IMAGE_MIME_BY_EXTENSION.values) {
            assertTrue(mime.startsWith("image/"), "$mime is not an image type")
        }
        // A file that is not an image has no entry at all — the map is a
        // fallback for images the OS does not know, not a type registry.
        assertNull(IdeFilePicker.IMAGE_MIME_BY_EXTENSION["txt"])
        assertNull(IdeFilePicker.IMAGE_MIME_BY_EXTENSION["pdf"])
        assertNull(IdeFilePicker.IMAGE_MIME_BY_EXTENSION["docx"])
    }

    @Test
    fun `the mime judgement is a plain prefix test`() {
        assertTrue(IdeFilePicker.isImageMime("image/png"))
        assertTrue(IdeFilePicker.isImageMime("IMAGE/PNG"))
        assertFalse(IdeFilePicker.isImageMime("text/plain"))
        assertFalse(IdeFilePicker.isImageMime(""))
    }

    @Test
    fun `the extension of a name is lowercase and has no dot`() {
        assertEquals("png", IdeFilePicker.extensionOf("shot.PNG"))
        assertEquals("gz", IdeFilePicker.extensionOf("archive.tar.gz"))
        assertEquals("", IdeFilePicker.extensionOf("README"))
        assertEquals("", IdeFilePicker.extensionOf("trailing."))
    }
}
