package com.aarogyam.staff

internal actual class SyncLock {
    actual fun <T> withLock(block: () -> T): T = synchronized(this) { block() }
}
