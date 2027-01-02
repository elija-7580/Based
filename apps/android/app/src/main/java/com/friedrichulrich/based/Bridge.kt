// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebSettings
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

/** The workspace asks for what is open with `:popover-open`, which came with this version. Before it nothing would appear, and nobody would say why. */
private const val LEAST_WEBVIEW = 114

private val CHROMIUM = Regex("""Chrome/(\d+)""")

/** Whether the web view that calls itself `agent` can show the workspace. The version of its package says nothing: Huawei counts its
 *  own, 14.0.2.309 may be Chromium 114. One that doesn't name its Chromium gets to try. */
fun drawsWorkspace(agent: String?): Boolean = (agent?.let(CHROMIUM::find)?.groupValues?.get(1)?.toIntOrNull() ?: LEAST_WEBVIEW) >= LEAST_WEBVIEW

/** What the web view of this device calls itself. Null where it can't be asked, for example while it is being updated. */
fun webViewAgent(context: Context): String? = try {
    WebSettings.getDefaultUserAgent(context)
} catch (error: RuntimeException) {
    Log.w("Based", "The web view does not say what it is", error)
    null
} catch (error: LinkageError) {
    Log.w("Based", "The web view could not be loaded", error)
    null
}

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
        fun supported(context: Context): Boolean = supported(WebViewFeature::isFeatureSupported) { webViewAgent(context) }

        // Even asking about a feature can load the provider, before a WebView exists.
        internal fun supported(feature: (String) -> Boolean, agent: () -> String?): Boolean = try {
            feature(WebViewFeature.WEB_MESSAGE_LISTENER) && feature(WebViewFeature.DOCUMENT_START_SCRIPT) && agent()?.let(::drawsWorkspace) == true
        } catch (_: RuntimeException) {
            false
        } catch (_: LinkageError) {
            // A failed class initializer, also on a second attempt.
            false
        }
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
        if (!send(to, mapOf("call" to id, "target" to target, "name" to name, "values" to values))) waiting.remove(id)?.invoke(null)
    }

    /** An event on the window of the workspace. */
    fun tell(event: String) { page?.let { send(it, mapOf("event" to event)) } }

    /** False when it could not be sent, for example for want of memory. */
    @SuppressLint("RequiresFeature")
    private fun send(to: JavaScriptReplyProxy, message: Map<String, Any?>): Boolean = runCatching { to.postMessage(json(message).toString()) }.isSuccess

    /** Whoever asked always hears something. A question without an answer would hold up everything behind it. */
    private fun answer(to: JavaScriptReplyProxy, id: Int, value: Any?, error: String?) = answered(value, error) { send(to, mapOf("reply" to id) + it) }

    private fun take(text: String, proxy: JavaScriptReplyProxy) {
        val message = runCatching { Reader.parseToJsonElement(text).jsonObject }.getOrNull() ?: return
        // The first word of every page. What the one before it was asked, nobody answers any more.
        if (message["to"].text == "hello") reset()
        page = proxy
        message["answer"]?.int?.let { id -> waiting.remove(id)?.invoke(message["value"].takeIf { it !is JsonNull }); return }
        val id = message["id"]?.jsonPrimitive?.intOrNull ?: return
        val to = message["to"].text ?: return
        val body = message["body"] as? JsonObject ?: return
        receive(to, body) { value, error -> answer(proxy, id, value, error) }
    }
}

/** How often the workspace has ended by itself lately. Three times within a minute is enough. */
class Crashes {
    private val times = ArrayDeque<Long>()
    fun again(now: Long): Boolean {
        times += now
        while (now - times.first() > 60_000) times.removeFirst()
        if (times.size < 3) return true
        times.clear()
        return false
    }
}

/** Sends the answer, or a short word that there is none when it is too large to be sent. */
internal fun answered(value: Any?, error: String?, send: (Map<String, Any?>) -> Boolean) {
    if (!send(if (error == null) mapOf("value" to value) else mapOf("error" to error)) && error == null) send(mapOf("error" to "This is too large for this device."))
}
