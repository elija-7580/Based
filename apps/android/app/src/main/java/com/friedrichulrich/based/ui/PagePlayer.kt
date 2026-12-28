// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
@file:OptIn(ExperimentalComposeUiApi::class)
package com.friedrichulrich.based.ui

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.VideoView
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.ScaleFactor
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.io.ByteArrayInputStream
import java.io.File
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

// Sound

/** Plays one file at a time. The card it belongs to shows where it is. `failed`: it could not be played.
 *  `refused`: somebody else has the sound and doesn't give it away. */
@Stable
class ThingPlayer(private val context: Context, private val scope: CoroutineScope, private val refused: () -> Unit, private val failed: () -> Unit) {
    var id by mutableStateOf<String?>(null); private set
    /** The file it plays. The block may have another one by now. */
    var source by mutableStateOf<String?>(null); private set
    var playing by mutableStateOf(false); private set
    /** Seconds. */
    var at by mutableDoubleStateOf(0.0); private set
    var length by mutableDoubleStateOf(0.0); private set
    private var player: MediaPlayer? = null
    private var ready = false
    private var held = false
    /** The file is ours and goes when the sound does. */
    private var file: File? = null
    private var clock: Job? = null
    private val sound get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    // Calls, alarms and other apps pause it.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(spoken).setOnAudioFocusChangeListener { if (it < 0) pause() }.build()

    fun play(next: String, address: Uri, own: File?, from: String?) {
        stop()
        val made = MediaPlayer()
        id = next
        source = from
        file = own
        player = made
        playing = true
        made.setAudioAttributes(spoken)
        made.setOnPreparedListener { if (player === made) { ready = true; length = maxOf(0, made.duration) / 1000.0; if (playing) begin() } }
        made.setOnCompletionListener { if (player === made) { playing = false; clock?.cancel(); at = 0.0; made.seekTo(0); sound.abandonAudioFocusRequest(focus) } }
        made.setOnErrorListener { _, _, _ -> if (player === made) { stop(); failed() }; true }
        try {
            if (own != null) made.setDataSource(own.path) else made.setDataSource(context, address)
            made.prepareAsync()
        } catch (_: Exception) { stop(); failed() }
    }

    private fun begin() {
        val made = player ?: return
        // During a call nobody gets the sound. The next tap asks again.
        if (sound.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { playing = false; refused(); return }
        made.start()
        clock?.cancel()
        clock = scope.launch { while (isActive) { if (!held) at = (made.currentPosition / 1000.0).coerceIn(0.0, if (length > 0) length else Double.MAX_VALUE); delay(250) } }
    }

    fun pause() {
        playing = false
        clock?.cancel()
        if (ready) player?.takeIf { it.isPlaying }?.pause()
        sound.abandonAudioFocusRequest(focus)
    }
    fun resume() { playing = true; if (ready) begin() }

    /** The finger lies on the scale: it moves, not the time. */
    fun move(to: Double) { held = true; at = to }
    fun drop() { held = false; if (ready) player?.seekTo((at * 1000).toLong(), MediaPlayer.SEEK_CLOSEST) }

    fun stop() {
        clock?.cancel()
        val old = player ?: return
        player = null
        ready = false
        held = false
        id = null
        source = null
        playing = false
        at = 0.0
        length = 0.0
        old.release()
        file?.parentFile?.deleteRecursively()
        file = null
        sound.abandonAudioFocusRequest(focus)
    }

    companion object { private val spoken: AudioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build() }
}

/** Moved to its end by hand. Going on from there means from the beginning. */
internal fun atEnd(at: Double, length: Double) = length > 0 && at >= length - 0.05

/** Where a sound or a film is, and how much of it is left. */
@Composable
fun PlayScale(at: Double, length: Double, modifier: Modifier = Modifier, move: (Double) -> Unit, drop: () -> Unit) {
    val most = if (length > 0) length else 1.0
    Row(modifier, Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        Slider(at.coerceIn(0.0, most).toFloat(), { move(it.toDouble()) }, Modifier.weight(1f).semantics { contentDescription = "Position"; stateDescription = clockWords(at) }, enabled = length > 0, valueRange = 0f..most.toFloat(), onValueChangeFinished = drop,
            colors = SliderDefaults.colors(thumbColor = palette.accent, activeTrackColor = palette.accent, inactiveTrackColor = palette.raised, disabledThumbColor = palette.accent, disabledActiveTrackColor = palette.accent, disabledInactiveTrackColor = palette.raised))
        val left = clockWords(maxOf(0.0, length - at))
        Words(left, Modifier.semantics { contentDescription = "Time left $left" }, Type.foot.digits(), palette.quiet, 1)
    }
}

// Over the page

/** A file over the whole screen, with its name and the way out. */
@Composable
private fun Over(name: String, close: () -> Unit, tools: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) = Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
    Column(Modifier.fillMaxSize().background(palette.paper).semantics { testTagsAsResourceId = true }.safeDrawingPadding()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            SignButton("xmark", "Close", Modifier.semantics { testTag = "thing-close" }, act = close)
            Words(name, Modifier.weight(1f).padding(horizontal = 6.dp), Type.body.semi(), lines = 1)
            tools()
        }
        content()
    }
}

@Composable
fun PictureView(name: String, image: ImageBitmap, share: (() -> Unit)?, close: () -> Unit) = Over(name, close, { share?.let { SignButton("square.and.arrow.up", "Share", act = it) } }) {
    // Opened to be seen large: a small picture grows up to the edge, but a tiny sign doesn't become a blur.
    val most = LocalDensity.current.density * 4
    val grows = remember(most) {
        object : ContentScale {
            override fun computeScaleFactor(srcSize: Size, dstSize: Size) = min(dstSize.width / srcSize.width, dstSize.height / srcSize.height).coerceAtMost(most).let { ScaleFactor(it, it) }
        }
    }
    var by by remember { mutableFloatStateOf(1f) }
    var to by remember { mutableStateOf(Offset.Zero) }
    Box(Modifier.weight(1f).fillMaxWidth().clipToBounds().pointerInput(Unit) {
        detectTransformGestures { _, pan, zoom, _ ->
            by = (by * zoom).coerceIn(1f, 8f)
            val (x, y) = size.width * (by - 1) / 2 to size.height * (by - 1) / 2
            to = Offset((to.x + pan.x).coerceIn(-x, x), (to.y + pan.y).coerceIn(-y, y))
        }
    }.pointerInput(Unit) { detectTapGestures(onDoubleTap = { by = if (by > 1f) 1f else 2.5f; to = Offset.Zero }) }) {
        Image(image, name, Modifier.fillMaxSize().padding(8.dp).graphicsLayer { scaleX = by; scaleY = by; translationX = to.x; translationY = to.y }.semantics { testTag = "thing-image" }, contentScale = grows)
    }
}

@Composable
fun FilmView(name: String, address: Uri, failed: () -> Unit, close: () -> Unit) = Over(name, close) {
    var view by remember { mutableStateOf<VideoView?>(null) }
    var playing by remember { mutableStateOf(true) }
    var held by remember { mutableStateOf(false) }
    var at by remember { mutableDoubleStateOf(0.0) }
    var length by remember { mutableDoubleStateOf(0.0) }
    /** It ran to its end, or was moved there. Then its button begins anew. */
    var ended by remember { mutableStateOf(false) }
    /** Some films don't say how long they are. */
    var ready by remember { mutableStateOf(false) }
    LaunchedEffect(view) {
        val film = view ?: return@LaunchedEffect
        while (isActive) { if (!held) at = film.currentPosition / 1000.0; delay(250) }
    }
    Box(Modifier.weight(1f).fillMaxWidth().background(Color.Black), Alignment.Center) {
        AndroidView({ context ->
            VideoView(context).apply {
                setOnPreparedListener { ready = true; length = maxOf(0, it.duration) / 1000.0; if (playing) start() }
                setOnCompletionListener { playing = false; ended = true; at = length }
                setOnErrorListener { _, _, _ -> close(); failed(); true }
                setVideoURI(address)
                contentDescription = name
                view = this
            }
        }, onRelease = { it.stopPlayback() })
        if (!ready) Ring(28.dp)
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp), Arrangement.spacedBy(8.dp), Alignment.CenterVertically) {
        SignButton(if (playing) "pause.fill" else "play.fill", if (playing) "Pause" else "Play") {
            val film = view ?: return@SignButton
            playing = !playing
            if (!playing) film.pause() else { if (ended) film.seekTo(0); ended = false; film.start() }
        }
        PlayScale(at, length, Modifier.weight(1f), { held = true; at = it }) { view?.seekTo((at * 1000).toInt()); ended = atEnd(at, length); held = false }
    }
}

/**
 * The page an HTML block makes. It may run, but it stands alone: its own document forbids it the network (htmlPreviewDoc in
 * packages/editor) and so does this view, nothing of the workspace is in it, and it can't lead anywhere else.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun HtmlView(name: String, html: String, follow: (String) -> Unit, close: () -> Unit) = Over(name, close) {
    val paper = palette.paper.toArgb()
    /** Not again by itself: what used up the memory once would do it a second time. */
    var gone by remember { mutableStateOf(false) }
    if (gone) Column(Modifier.weight(1f).fillMaxWidth(), Arrangement.spacedBy(16.dp, Alignment.CenterVertically), Alignment.CenterHorizontally) { Words("This page stopped working."); SoftButton("Try again") { gone = false } }
    else AndroidView({ context ->
        WebView(context).apply {
            setBackgroundColor(paper)
            settings.javaScriptEnabled = true
            settings.blockNetworkLoads = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.setGeolocationEnabled(false)
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    // Only outward, and only by hand: a link of Based in foreign code does nothing.
                    val scheme = request.url.scheme?.lowercase()
                    if (request.hasGesture() && (scheme == "https" || scheme == "http")) follow(request.url.toString())
                    return true
                }
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                    if (request.url.scheme in setOf("data", "about", "blob")) null else WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                // Without an answer here Android ends the whole app with it.
                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { gone = true; return true }
            }
            loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        }
    }, Modifier.weight(1f).fillMaxWidth().semantics { testTag = "thing-page" }, onRelease = { it.destroy() })
}
