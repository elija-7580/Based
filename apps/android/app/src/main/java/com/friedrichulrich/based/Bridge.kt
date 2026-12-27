// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.annotation.SuppressLint
import android.net.Uri
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.friedrichulrich.based.model.Reader
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

fun json(value: Any?): JsonElement = when (value) {
    null -> JsonNull
    is JsonElement -> value
    is String -> JsonPrimitive(value)
    is Boolean -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is Map<*, *> -> JsonObject(value.entries.associate { it.key.toString() to json(it.value) })
    is Iterable<*> -> JsonArray(value.map(::json))
    is Array<*> -> JsonArray(value.map(::json))
    else -> JsonPrimitive(value.toString())
}
val JsonElement?.text: String? get() = (this as? JsonPrimitive)?.contentOrNull
val JsonElement?.int: Int? get() = (this as? JsonPrimitive)?.intOrNull

/**
 * The only way between the workspace and the app. The web part talks to `window.webkit.messageHandlers`, as it does on the
 * iPhone; the script below puts those there. Only the bundled page itself may use it, never a frame inside of it, and
 * what goes over is JSON: no text ever becomes a script.
 */
class Bridge(private val receive: (to: String, body: JsonObject, reply: (Any?, String?) -> Unit) -> Unit) {
    private var page: JavaScriptReplyProxy? = null
    private var count = 0
    /** The page has said that it is there. */
    val open: Boolean get() = page != null
    private val waiting = HashMap<Int, (JsonElement?) -> Unit>()

    companion object {
        val supported: Boolean get() = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
    }

    @SuppressLint("RequiresFeature")
    fun attach(view: WebView, more: String = "") {
        val own = setOf(Routes.ORIGIN)
        WebViewCompat.addWebMessageListener(view, "basedShellPort", own) { _, message: WebMessageCompat, origin: Uri, isMain, proxy ->
            if (isMain && Routes.isLocal(origin)) take(message.data ?: "", proxy)
        }
        val script = view.context.assets.open("bridge.js").use { it.readBytes().decodeToString() }
        WebViewCompat.addDocumentStartJavaScript(view, script + more, own)
    }

    /** The page is gone: nobody answers any more. */
    fun reset() {
        page = null
        val left = waiting.values.toList()
        waiting.clear()
        left.forEach { it(null) }
    }

    /** `target` is "screens" (window.basedScreens.act) or "bars" (window.basedBars). */
    fun call(target: String, name: String, values: List<Any?>, done: ((JsonElement?) -> Unit)? = null) {
        val to = page ?: run { done?.invoke(null); return }
        val id = ++count
        if (done != null) waiting[id] = done
        send(to, mapOf("call" to id, "target" to target, "name" to name, "values" to values))
    }

    /** An event on the window of the workspace. */
    fun tell(event: String) { page?.let { send(it, mapOf("event" to event)) } }

    @SuppressLint("RequiresFeature")
    private fun send(to: JavaScriptReplyProxy, message: Map<String, Any?>) { runCatching { to.postMessage(json(message).toString()) } }

    private fun take(text: String, proxy: JavaScriptReplyProxy) {
        val message = runCatching { Reader.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
        // The first word of every page. What the one before it was asked, nobody answers any more.
        if (message["to"].text == "hello") reset()
        page = proxy
        message["answer"]?.int?.let { id -> waiting.remove(id)?.invoke(message["value"].takeIf { it !is JsonNull }); return }
        val id = message["id"]?.jsonPrimitive?.intOrNull ?: return
        val to = message["to"].text ?: return
        val body = message["body"] as? JsonObject ?: return
        receive(to, body) { value, error -> send(proxy, if (error == null) mapOf("reply" to id, "value" to value) else mapOf("reply" to id, "error" to error)) }
    }
}
