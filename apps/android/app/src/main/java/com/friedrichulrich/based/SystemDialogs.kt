// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

/** Android answers a launcher, not a particular request. A cancelled request must keep its place until
 *  that answer comes back, or a new caller could receive the previous choice. Used on the UI thread. */
internal class SystemDialog<T : Any> {
    private var waiting = false
    private var receiver: T? = null

    fun begin(next: T): Boolean {
        if (waiting) return false
        waiting = true
        receiver = next
        return true
    }

    fun cancel(request: T? = null) {
        if (request == null || request === receiver) receiver = null
    }

    fun finish(): T? {
        waiting = false
        return receiver.also { receiver = null }
    }
}

/** Apply the same rules to a tap in the web view and one in Compose. */
internal fun externalFile(scheme: String?, authority: String?, app: String): Boolean =
    scheme == "content" && !authority.isNullOrBlank() && !authority.substringAfterLast('@').startsWith(app)

internal fun <T> selectedFiles(files: List<T>, multiple: Boolean, accepts: (T) -> Boolean): List<T> {
    val selected = files.asSequence().filter(accepts).distinct()
    return if (multiple) selected.toList() else selected.take(1).toList()
}
