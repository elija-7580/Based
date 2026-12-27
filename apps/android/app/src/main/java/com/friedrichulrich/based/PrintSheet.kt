// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.app.Activity
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/** Prints a page the workspace has laid out (apps/web/src/mail/print.ts). Scripts stay off, and what may load the document says itself. */
class PrintSheet(private val activity: Activity) {
    /** The page has to live until Android has drawn it on paper, so it stays until the next one. */
    private var page: WebView? = null
    private var ended: ((Boolean) -> Unit)? = null

    /** `ended` says whether the window of Android stands. */
    fun print(html: String, title: String, ended: (Boolean) -> Unit) {
        close()
        this.ended = ended
        val made = WebView(activity)
        page = made
        made.settings.apply { javaScriptEnabled = false; allowFileAccess = false; allowContentAccess = false }
        made.webViewClient = object : WebViewClient() {
            // Only our own document loads.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            // It shares its process with the workspace. Unanswered, Android would end the whole app.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { if (view === page) close(); return true }
            override fun onPageFinished(view: WebView, url: String) { if (view === page) show(view, title.ifBlank { "Based" }) }
        }
        made.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
    }

    fun close() {
        finish(false)
        page?.destroy()
        page = null
    }

    private fun show(view: WebView, title: String) {
        if (ended == null) return
        // In thousandths of an inch, the same edge as on the iPhone.
        val edge = 583
        val paper = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).setMinMargins(PrintAttributes.Margins(edge, edge, edge, edge)).build()
        finish(runCatching { activity.getSystemService(PrintManager::class.java).print(title, view.createPrintDocumentAdapter(title), paper) }.isSuccess)
    }

    private fun finish(stands: Boolean) {
        val tell = ended
        ended = null
        tell?.invoke(stands)
    }
}
