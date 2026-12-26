// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.content.res.AssetManager
import android.net.Uri
import android.util.Base64
import android.webkit.MimeTypeMap
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest

object Routes {
    /** The same address as in the iPhone app. A stable one keeps the database of the workspace across launches. Nothing listens
     *  there: the app itself answers before a request leaves it. */
    const val ORIGIN = "http://127.0.0.1:54781"

    fun isLocal(url: Uri): Boolean = url.scheme == "http" && url.encodedAuthority == "127.0.0.1:54781"

    /** `based://pair?token=bdp_…&url=https://…`, and nothing else beside it. */
    fun pairingLink(text: String): String? {
        if (text.toByteArray().size > 4096) return null
        val url = runCatching { java.net.URI(text) }.getOrNull() ?: return null
        if (url.scheme != "based" || url.rawAuthority != "pair" || !url.rawPath.isNullOrEmpty() || url.rawFragment != null) return null
        val items = (url.rawQuery ?: return null).split("&").map { it.split("=", limit = 2) }
        if (items.size != 2 || items.any { it.size != 2 }) return null
        fun value(name: String) = items.firstOrNull { it[0] == name }?.let { runCatching { java.net.URLDecoder.decode(it[1], "UTF-8") }.getOrNull() }
        val token = value("token") ?: return null
        val server = runCatching { java.net.URI(value("url") ?: return null) }.getOrNull() ?: return null
        val sound = token.startsWith("bdp_") && token.length > 4 && (server.scheme == "https" || server.scheme == "http") && !server.host.isNullOrEmpty()
            && server.rawUserInfo == null && server.rawFragment == null
        return if (sound) text else null
    }

    /** Where an attachment or an export is stored: only its name, never a way through folders. */
    fun fileName(text: String): String {
        val last = text.replace('\\', '/').substringAfterLast('/').filter { !it.isISOControl() }.trimStart('.').trim().ifEmpty { return "File" }
        // Android takes 255 bytes, not letters. The ending stays: it says which app can open the file.
        val end = last.substringAfterLast('.', "").takeIf { it.length in 1..10 }?.let { ".$it" }.orEmpty()
        var name = last.dropLast(end.length).take(120 - end.length)
        while (name.toByteArray().size > 200) name = name.dropLast(1)
        if (name.lastOrNull()?.isHighSurrogate() == true) name = name.dropLast(1)
        return name + end
    }
}

/** Gives the web view the workspace that lies in the app, with the same rules as the host of the iPhone app (BundleHost.swift). */
class Host(private val assets: AssetManager, private val picked: (String) -> InputStream?) {
    private val policy: String by lazy {
        // Permit the inline appearance bootstrap by its exact digest; no general inline scripts.
        val html = assets.open("web/index.html").use { it.readBytes().decodeToString() }
        val scripts = html.split("<script>").drop(1).joinToString("") {
            val digest = MessageDigest.getInstance("SHA-256").digest(it.substringBefore("</script>").toByteArray())
            " 'sha256-" + Base64.encodeToString(digest, Base64.NO_WRAP) + "'"
        }
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:$scripts; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
            "connect-src 'self' https: http: wss: ws: blob: data:; img-src 'self' blob: data: https:; media-src 'self' blob: data: https:; " +
            "font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-src 'self' blob:; frame-ancestors 'none'; form-action 'self'"
    }

    /** Null: not ours, the web view fetches it itself. */
    fun answer(request: WebResourceRequest): WebResourceResponse? {
        if (!Routes.isLocal(request.url)) return null
        val path = (request.url.path ?: "/").let { if (it == "/") "/index.html" else it }
        if (request.method != "GET" || path.split("/").any { it == ".." || it == "." }) return missing()
        // A file a hand has just chosen, once and only for the page that asked (bridge.js).
        if (path.startsWith(PICKED)) return picked(path.removePrefix(PICKED))?.let { WebResourceResponse("application/octet-stream", null, 200, "OK", headers(), it) } ?: missing()
        val body = try { assets.open("web$path", AssetManager.ACCESS_STREAMING) } catch (_: IOException) { return missing() }
        val type = when (val ending = path.substringAfterLast('.', "")) {
            "wasm" -> "application/wasm"
            "js", "mjs" -> "text/javascript"
            "css" -> "text/css"
            "html" -> "text/html"
            "woff2" -> "font/woff2"
            "svg" -> "image/svg+xml"
            "json" -> "application/json"
            "webmanifest" -> "application/manifest+json"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending) ?: "application/octet-stream"
        }
        val text = type.startsWith("text/") || type.endsWith("json") || type.endsWith("xml")
        return WebResourceResponse(type, if (text) "utf-8" else null, 200, "OK", headers(), body)
    }

    companion object { const val PICKED = "/__picked/" }

    private fun headers() = mapOf(
        "Content-Security-Policy" to policy, "Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer",
    )
    private fun missing() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers(), ByteArrayInputStream(ByteArray(0)))
}
