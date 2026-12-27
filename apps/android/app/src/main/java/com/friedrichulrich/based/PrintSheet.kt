// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintJob
import android.print.PrintJobInfo
import android.print.PrintManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/** Prints a page the workspace has laid out (apps/web/src/mail/print.ts). Scripts stay off, and what may load the document says itself. */
class PrintSheet(private val activity: Activity) {
    /** The page has to live until Android has drawn it on paper, so it stays until the next one. */
    private var page: WebView? = null
    private var ended: ((Boolean) -> Unit)? = null
    /** While its window stands, Android still reads our page: nothing else may take its place. */
    private var job: PrintJob? = null
    private var laid = false

    /** `ended` says whether the window of Android stands. */
    fun print(html: String, title: String, ended: (Boolean) -> Unit) {
        // Made (started) is the window with its preview, still open.
        if (job?.info?.state == PrintJobInfo.STATE_CREATED) { ended(false); return }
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
            override fun onPageCommitVisible(view: WebView, url: String) { if (view === page) laid = true }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (view === page && request.isForMainFrame) close() }
            override fun onPageFinished(view: WebView, url: String) { if (view === page) show(view, title.ifBlank { "Based" }) }
        }
        made.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        // A picture whose server is silent must not hold up the words.
        Handler(Looper.getMainLooper()).postDelayed({ if (page === made && this.ended != null) { if (laid) show(made, title.ifBlank { "Based" }) else close() } }, 15_000)
    }

    fun close() {
        finish(false)
        page?.destroy()
        page = null
        job = null
        laid = false
    }

    private fun show(view: WebView, title: String) {
        if (ended == null) return
        // In thousandths of an inch, the same edge as on the iPhone.
        val edge = 583
        val paper = PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).setMinMargins(PrintAttributes.Margins(edge, edge, edge, edge)).build()
        finish(runCatching { job = activity.getSystemService(PrintManager::class.java).print(title, view.createPrintDocumentAdapter(title), paper) }.isSuccess)
    }

    private fun finish(stands: Boolean) {
        val tell = ended
        ended = null
        tell?.invoke(stands)
    }
}
