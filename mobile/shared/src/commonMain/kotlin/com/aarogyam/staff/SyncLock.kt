package com.aarogyam.staff

/** A reentrant lock for short synchronous critical sections across JVM, Android and iOS. */
internal expect class SyncLock() {
    fun <T> withLock(block: () -> T): T
}
