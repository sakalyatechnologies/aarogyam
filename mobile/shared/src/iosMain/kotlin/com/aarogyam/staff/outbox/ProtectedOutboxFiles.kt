package com.aarogyam.staff.outbox

import kotlinx.cinterop.BetaInteropApi
import kotlinx.cinterop.ExperimentalForeignApi
import kotlinx.cinterop.addressOf
import kotlinx.cinterop.usePinned
import platform.Foundation.NSApplicationSupportDirectory
import platform.Foundation.NSData
import platform.Foundation.NSDataWritingAtomic
import platform.Foundation.NSDataWritingFileProtectionComplete
import platform.Foundation.NSFileManager
import platform.Foundation.NSFileProtectionComplete
import platform.Foundation.NSFileProtectionKey
import platform.Foundation.NSFileSize
import platform.Foundation.NSNumber
import platform.Foundation.NSURL
import platform.Foundation.NSURLIsExcludedFromBackupKey
import platform.Foundation.NSUserDomainMask
import platform.Foundation.create
import platform.Foundation.writeToFile
import platform.posix.memcpy

/**
 * Queued photos in the app's Application Support directory (`aarogyam/outbox-files`), private to the
 * app, excluded from iCloud backup, with `NSFileProtectionComplete`: unreadable while the phone is
 * locked. File names are the entry ids, never anything about the patient.
 */
@OptIn(ExperimentalForeignApi::class, BetaInteropApi::class)
class ProtectedOutboxFiles : OutboxFiles {
    private val fm = NSFileManager.defaultManager

    private val directory: String by lazy {
        val base =
            (fm.URLsForDirectory(NSApplicationSupportDirectory, NSUserDomainMask).firstOrNull() as? NSURL)?.path
                ?: error("no_app_support")
        val parent = "$base/aarogyam"
        val dir = "$parent/outbox-files"
        fm.createDirectoryAtPath(
            dir,
            withIntermediateDirectories = true,
            attributes = mapOf(NSFileProtectionKey to NSFileProtectionComplete),
            error = null,
        )
        NSURL.fileURLWithPath(parent).setResourceValue(
            NSNumber(bool = true),
            forKey = NSURLIsExcludedFromBackupKey,
            error = null,
        )
        NSURL.fileURLWithPath(dir).setResourceValue(
            NSNumber(bool = true),
            forKey = NSURLIsExcludedFromBackupKey,
            error = null,
        )
        dir
    }

    override fun write(
        name: String,
        bytes: ByteArray,
    ) {
        val target = pathFor(name)
        val data =
            if (bytes.isEmpty()) {
                NSData()
            } else {
                bytes.usePinned {
                    NSData.create(bytes = it.addressOf(0), length = bytes.size.toULong())
                }
            }
        check(data.writeToFile(target, NSDataWritingAtomic or NSDataWritingFileProtectionComplete, null)) {
            "write_failed"
        }
    }

    override fun read(name: String): ByteArray? {
        val data = NSData.create(contentsOfFile = pathFor(name)) ?: return null
        val out = ByteArray(data.length.toInt())
        if (out.isNotEmpty()) out.usePinned { memcpy(it.addressOf(0), data.bytes, data.length) }
        return out
    }

    override fun delete(name: String) {
        fm.removeItemAtPath(pathFor(name), null)
    }

    override fun totalBytes(): Long =
        (fm.contentsOfDirectoryAtPath(directory, null) ?: emptyList<Any?>()).sumOf { entry ->
            val attrs = fm.attributesOfItemAtPath("$directory/$entry", null)
            (attrs?.get(NSFileSize) as? NSNumber)?.longLongValue ?: 0L
        }

    override fun clear() {
        (fm.contentsOfDirectoryAtPath(directory, null) ?: emptyList<Any?>()).forEach { entry ->
            fm.removeItemAtPath("$directory/$entry", null)
        }
    }

    private fun pathFor(name: String): String {
        require(
            name.isNotBlank() &&
                '/' !in name &&
                '\\' !in name &&
                name != "." &&
                name != ".." &&
                !name.endsWith(".tmp"),
        ) { "bad_name" }
        return "$directory/$name"
    }
}
