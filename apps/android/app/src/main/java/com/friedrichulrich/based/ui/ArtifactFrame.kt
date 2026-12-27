// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Color
import android.graphics.Outline
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.friedrichulrich.based.Part
import com.friedrichulrich.based.Store
import com.friedrichulrich.based.text
import java.io.ByteArrayInputStream
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * Runs the page of an artifact above the place the workspace keeps free for it (apps/web/src/mobile/ArtifactFrame.tsx).
 * Foreign code never runs in the web view of Based, which has the bridge to this app. Here it stands alone, as in HtmlView:
 * its own document forbids it the network, nothing is stored, and it can't lead anywhere else. The rules are those of
 * ArtifactFrame.swift.
 */
class ArtifactFrame(private val store: Store, private val scope: CoroutineScope) {
    /** Out of sight it lets every finger through to the workspace. */
    private class Page(context: Context) : WebView(context) {
        var open = false
        override fun dispatchTouchEvent(event: MotionEvent): Boolean = open && super.dispatchTouchEvent(event)
    }

    private var page: Page? = null
    private var id: String? = null
    /** Reports the workspace has not taken yet. A page that never stops talking is not listened to for a while. */
    private var waiting = 0

    fun owns(view: View): Boolean = view === page

    /** `browser` is the workspace, this lies directly above it. `covered`: something lies above its page there. */
    fun update(browser: View, covered: Boolean) {
        val model = store.frame
        val root = browser.parent as? FrameLayout
        if (model == null || root == null) { remove(); return }
        if (model.id != id) begin(model.id, root, root.indexOfChild(browser) + 1)
        val page = page ?: return
        val density = page.resources.displayMetrics.density
        fun px(value: Double) = (value * density).roundToInt()
        val room = page.layoutParams as FrameLayout.LayoutParams
        val next = listOf(px(model.x), px(model.y), px(model.width), px(model.height))
        if (next != listOf(room.leftMargin, room.topMargin, room.width, room.height)) {
            room.leftMargin = next[0]
            room.topMargin = next[1]
            room.width = next[2]
            room.height = next[3]
            page.layoutParams = room
        }
        // Not gone: it may still be drawing, and has to say so.
        page.open = model.shown && !covered
        page.alpha = if (page.open) 1f else 0f
        page.importantForAccessibility = if (page.open) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        if (!page.open && page.hasFocus()) page.clearFocus()
    }

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    private fun begin(next: String, root: FrameLayout, at: Int) {
        remove()
        id = next
        val made = Page(root.context)
        page = made
        // Before anything else. With a profile of its own it also gets a process of its own: an endless loop in it doesn't hold up Based.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) { ProfileStore.getInstance().getOrCreateProfile(NAME); WebViewCompat.setProfile(made, NAME) }
        made.settings.apply {
            javaScriptEnabled = true
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
        }
        made.setBackgroundColor(Color.TRANSPARENT)
        made.overScrollMode = View.OVER_SCROLL_NEVER
        made.alpha = 0f
        made.tag = "artifact-page"
        made.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) = outline.setRoundRect(0, 0, view.width, view.height, 12 * view.resources.displayMetrics.density)
        }
        made.clipToOutline = true
        // The workspace leaves the room for bars and keyboard already. Counted here too, it would be twice.
        ViewCompat.setOnApplyWindowInsetsListener(made) { _, _ -> WindowInsetsCompat.CONSUMED }
        made.webViewClient = Client(next)
        // A document without an address has no origin that could be named here. Nothing else ever loads in this view.
        WebViewCompat.addWebMessageListener(made, NAME, setOf("*")) { view, message, _, isMain, _ -> if (view === page && isMain) hear(next, message.data ?: "") }
        WebViewCompat.addDocumentStartJavaScript(made, EARS, setOf("*"))
        root.addView(made, at, FrameLayout.LayoutParams(0, 0))
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            // Without a document another page has come by now, and it tells itself.
            val html = store.ask(Part.frame, "document", next).text ?: return@launch
            if (page === made) made.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        }
    }

    fun remove() {
        id = null
        waiting = 0
        val old = page ?: return
        page = null
        (old.parent as? ViewGroup)?.removeView(old)
        old.destroy()
    }

    /** Foreign words. They go on as text, and the workspace takes only what it knows. */
    private fun hear(from: String, text: String) {
        if (text.isEmpty() || text.length > LONGEST || waiting >= MOST) return
        waiting++
        scope.launch(start = CoroutineStart.UNDISPATCHED) {
            store.ask(Part.frame, "said", from, text)
            if (id == from) waiting--
        }
    }

    private inner class Client(private val own: String) : WebViewClient() {
        override fun onPageFinished(view: WebView, url: String) { if (view === page) store.act(Part.frame, "ready", own) }
        /** Everything it tries is refused, links as well: code can press them too, and an address can carry away what somebody typed here. */
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
            if (request.url.scheme in setOf("data", "about", "blob")) null else WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
        /** Not again by itself: what used up the memory once would do it a second time. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // It goes at once: until the workspace takes the place away, any `update` would show the dead view again. The id stays, so none begins anew.
            if (view === page) { remove(); id = own; store.act(Part.frame, "stopped", own) }
            return true
        }
    }

    private companion object {
        const val NAME = "basedFrame"
        const val MOST = 20
        /** The state of an app is at most 64 KiB of JSON (artifactStorage.ts), packed once more it may double. */
        const val LONGEST = 200_000
        /** The page speaks to its parent, which here is itself. Of what it says only the reports and the state of the app go on. */
        const val EARS = """(() => {
  const port = window.$NAME, send = port.postMessage.bind(port), pack = JSON.stringify;
  window.addEventListener("message", (e) => {
    const said = e.data;
    if (!said || typeof said !== "object" || !("basedPreview" in said || "ticket" in said)) return;
    let text; try { text = pack(said); } catch { return; }
    if (text && text.length <= $LONGEST) send(text);
  });
})();"""
    }
}
