// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.OpenableColumns
import android.util.Base64
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.MimeTypeMap
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.ui.platform.AndroidUiDispatcher
import androidx.compose.ui.platform.ComposeView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.ViewGroupCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.friedrichulrich.based.model.BarsState
import com.friedrichulrich.based.model.Confirm
import com.friedrichulrich.based.model.MenuItem
import com.friedrichulrich.based.model.Reader
import com.friedrichulrich.based.model.read
import com.friedrichulrich.based.ui.ArtifactFrame
import com.friedrichulrich.based.ui.BarsView
import com.friedrichulrich.based.ui.StageView
import com.friedrichulrich.based.ui.isWide
import com.friedrichulrich.based.ui.roomAbove
import com.friedrichulrich.based.ui.roomBelow
import com.friedrichulrich.based.ui.scanFolder
import androidx.compose.ui.unit.dp
import java.io.File
import java.io.InputStream
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement

/** The workspace. Over a screen of Compose it is transparent and lets taps through, except where it shows something. */
class BasedWebView(context: Context) : WebView(context) {
    var gives = false
    /** While it gives way, nobody hears of a finger: what lies below is about to change. */
    var settles = false
    /** What the workspace still shows above a screen of ours, in the pixels of this view. */
    var islands: List<android.graphics.RectF> = emptyList()

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN && gives && islands.none { it.contains(event.x, event.y) }) return settles
        return super.dispatchTouchEvent(event)
    }
}

/**
 * Three layers: the screens of Compose, the workspace above them, and the bars and sheets of Compose on top. Data and rules
 * live in the workspace (apps/web), which lies in the app and runs without a server.
 */
class MainActivity : ComponentActivity() {
    /** With the clock of the screen: what moves in Shell.kt runs in here. */
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + AndroidUiDispatcher.Main)
    private lateinit var haptics: Haptics
    private lateinit var shell: Shell
    private lateinit var root: FrameLayout
    private lateinit var stage: ComposeView
    private val bridge = Bridge(::receive)
    /** The workspace says whether that recording really ends. Knows it nothing of it, the notification has outlived it. */
    private val stopRecording: (String) -> Unit = { id -> bridge.call("stop", "", listOf(id)) { if (it.text == "false") RecordingService.report(applicationContext, id, "ended", 0) } }
    private var browser: BasedWebView? = null
    private val artifact by lazy { ArtifactFrame(shell.store, scope) }
    private var link: String? = null
    private val paper = PrintSheet(this)
    /** Told once the person is back from signing in at a service. No password and no code passes through here: the service hands
     *  the code to the Based server (apps/web/src/mobile/signInSheet.ts). */
    private var signing: ((opened: Boolean) -> Unit)? = null
    private var away = false
    private var safe = floatArrayOf(0f, 0f, 0f, 0f)
    private var keyboard = 0f
    private var told = emptyList<Int>()
    private class FileChoice(val multiple: Boolean, val accept: (List<Uri>) -> Unit)
    private val choice = SystemDialog<FileChoice>()
    private val wish = SystemDialog<PermissionRequest>()
    /** Recording a voice note, or reading the code that pairs a device. Nothing else, and never both at once. */
    private fun needs(request: PermissionRequest): String? = when (request.resources.singleOrNull()) {
        PermissionRequest.RESOURCE_AUDIO_CAPTURE -> Manifest.permission.RECORD_AUDIO
        PermissionRequest.RESOURCE_VIDEO_CAPTURE -> Manifest.permission.CAMERA
        else -> null
    }

    /** Chosen and not read yet. Read from other threads by the web view. */
    @Volatile private var picked = java.util.concurrent.ConcurrentHashMap<String, Uri>()
    private val files = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        // Android ended Based while the file was being chosen, and the page that asked is gone.
        val request = choice.finish() ?: run { if (result.resultCode == RESULT_OK) Toast.makeText(this, "Based was restarted. Choose the file again.", Toast.LENGTH_LONG).show(); return@registerForActivityResult }
        val all = if (result.resultCode != RESULT_OK) emptyList() else runCatching {
            val data = result.data
            // Some document providers give multiple selections only as ClipData.
            val clip = data?.clipData
            val many = if (clip == null) emptyList() else (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
            many.ifEmpty { WebChromeClient.FileChooserParams.parseResult(result.resultCode, data).orEmpty().toList() }
        }.getOrDefault(emptyList())
        request.accept(selectedFiles(all, request.multiple) { externalFile(it.scheme, it.authority, packageName) })
    }
    /** A file of the app for one request of the bundled page, or `null` to take it back. */
    private fun lend(id: String, file: File?) { if (file == null) picked.remove(id) else picked[id] = Uri.fromFile(file) }
    private fun held(id: String): InputStream? = picked.remove(id)?.let { runCatching { contentResolver.openInputStream(it) }.getOrNull() }
    // A tap on one of our own screens: the web view opens nothing for it, because it never saw a finger.
    private fun pick(body: JsonObject, reply: (Any?, String?) -> Unit) {
        val multiple = body["multiple"].text == "true"
        val page = picked
        val request = FileChoice(multiple) { all ->
            scope.launch {
                val info = withContext(Dispatchers.IO) { all.map { uri ->
                    val id = UUID.randomUUID().toString()
                    page[id] = uri
                    val name = runCatching { contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } }.getOrNull()
                    mapOf("at" to Host.PICKED + id, "name" to Routes.fileName(name ?: "File"), "type" to (runCatching { contentResolver.getType(uri) }.getOrNull() ?: ""))
                } }
                if (page === picked) reply(info, null)
            }
        }
        if (!choice.begin(request)) { reply(emptyList<Any>(), null); return }
        val kinds = body["accept"].text.orEmpty().split(",").map { it.trim().lowercase() }.filter { it.isNotEmpty() }
            .map { if (it.startsWith(".")) MimeTypeMap.getSingleton().getMimeTypeFromExtension(it.drop(1)) ?: "*/*" else it }.distinct()
        val ask = Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(kinds.singleOrNull() ?: "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        if (kinds.size > 1 && "*/*" !in kinds) ask.putExtra(Intent.EXTRA_MIME_TYPES, kinds.toTypedArray())
        try { files.launch(ask) } catch (_: ActivityNotFoundException) { choice.finish(); reply(null, "No app can choose files.") }
    }
    private val sensors = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { answers ->
        wish.finish()?.let { if (answers[needs(it)] == true) it.grant(it.resources) else it.deny() }
    }

    private fun forgetDialogs() {
        wish.cancel()
        choice.cancel()
        picked = java.util.concurrent.ConcurrentHashMap()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        haptics = Haptics(applicationContext)
        shell = Shell(this, scope, haptics, bridge, ::lend)
        // The pages of a scan that was never taken over, and photos nobody has asked for in a day. No form stands here yet that could still want them.
        scope.launch(Dispatchers.IO) { scanFolder(applicationContext).deleteRecursively(); shell.shots.sweep() }
        shell.changed = { paint(); settle() }
        root = FrameLayout(this)
        stage = ComposeView(this).apply { id = R.id.stage; setContent { StageView(shell) } }
        root.addView(stage, MATCH_PARENT, MATCH_PARENT)
        // Each with a name of its own, or Android keeps the state of only one of them.
        root.addView(ComposeView(this).apply { id = R.id.bars; setContent { BarsView(shell, ::open, ::escape, ::wide) } }, MATCH_PARENT, MATCH_PARENT)
        // Before Android 11 the web view would keep the insets from the bars that lie over it.
        ViewGroupCompat.installCompatInsetsDispatch(root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            val density = resources.displayMetrics.density
            // Held sideways, the camera and the bar of Android lie at the sides. Everything of ours stands between them.
            root.setPadding(bars.left, 0, bars.right, 0)
            safe = floatArrayOf(bars.top / density, 0f, bars.bottom / density, 0f)
            keyboard = ime.bottom / density
            settle()
            insets
        }
        setContentView(root)
        RecordingService.stop = stopRecording
        RecordingService.report(this, null, "ended", 0)
        paint()
        // Made anew, the activity still has the intent it once began with.
        if (savedInstanceState == null) take(intent)
        open()
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); take(intent) }

    private fun take(intent: Intent?) {
        // Opened again from the recent apps, an old link comes along. It counted once.
        if (intent?.action != Intent.ACTION_VIEW || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        link = Routes.pairingLink(intent.dataString ?: return) ?: return
        bridge.tell("based:pair")
    }

    override fun onPause() { super.onPause(); away = true }

    override fun onStop() {
        DraftFiles.of(this).flush()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        if (away) signed()
        away = false
        // Something may have been shared while the app was behind.
        bridge.tell("based:capture-inbox")
    }

    override fun onDestroy() {
        // Opened again at once, the next activity stands before this one is gone: then the recording is no longer ours.
        if (RecordingService.stop === stopRecording) { RecordingService.stop = null; RecordingService.report(applicationContext, null, "ended", 0) }
        scope.cancel()
        paper.close()
        artifact.remove()
        browser?.destroy()
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); browser?.let(::zoom); paint(); settle() }

    private fun night() = shell.look ?: (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)

    /** The clock and the gesture bar take the ink that fits the look, also one chosen in Settings. The start is light at the top in any look. */
    private fun paint() {
        val dark = night()
        val style = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(style, style)
        if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
        WindowCompat.getInsetsController(window, root).apply { isAppearanceLightStatusBars = !dark || shell.bars?.plain == true || shell.starts; isAppearanceLightNavigationBars = !dark || shell.starts && shell.store.start?.open?.isAllDesk == true }
    }

    // The workspace

    /** The text size of Android reaches the workspace as well. */
    private fun zoom(view: WebView) { view.settings.textZoom = (100 * resources.configuration.fontScale).toInt().coerceIn(85, 130) }

    @SuppressLint("SetJavaScriptEnabled")
    private fun open() {
        shell.failed = null
        shell.ready = false
        browser?.let { root.removeView(it); it.destroy() }
        browser = null
        if (!Bridge.supported(this)) { shell.failed = "Based needs a newer Android System WebView. Update it in your app store, or update the system in Settings, and open Based again. Your data is still on this device."; return }
        val view = BasedWebView(this)
        browser = view
        view.setBackgroundColor(Color.TRANSPARENT)
        view.overScrollMode = View.OVER_SCROLL_NEVER
        view.isVerticalScrollBarEnabled = false
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        zoom(view)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        view.webViewClient = Client(Host(assets, ::held))
        view.webChromeClient = Chrome()
        // Based says itself how much room the bars take (--safe-*), and gives way to the keyboard. Counted by the web view too, it would be twice.
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, _ -> WindowInsetsCompat.CONSUMED }
        bridge.attach(view, seed())
        root.addView(view, 1, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        told = emptyList()
        settle()
        view.loadUrl(Routes.ORIGIN + "/")
    }

    /** UI tests fill the workspace of their emulator with examples (ui-test.sh). Never part of a release build. */
    private fun seed(): String {
        if (!BuildConfig.DEBUG || intent?.getBooleanExtra("seed", false) != true) return ""
        fun script(name: String) = runCatching { assets.open(name).use { it.readBytes().decodeToString() } }.getOrDefault("")
        val mail = if (intent.getBooleanExtra("mail", false)) script("mail.js") else ""
        val asks = (if (intent.getBooleanExtra("asks", false)) "window.basedAsks = true;" else "") + if (intent.getBooleanExtra("peers", false)) "window.basedPeers = true;" else ""
        return "\n;$asks window.addEventListener('DOMContentLoaded', () => {$mail\n${script("seed.js")}\n});"
    }

    private val crashes = Crashes()
    /** It ends again and again: loading it once more would only go round in circles. The way back begins at Home. */
    private fun stop() {
        browser?.let { root.removeView(it); it.destroy() }
        browser = null
        shell.failed = "Based closed several times in a row, maybe because this device is short of memory. Close other apps and try again. Your data is still on this device."
    }

    private fun fail() {
        bridge.reset()
        shell.show(null)
        shell.failed = "Based couldn’t load the local workspace. Your data is still on this device."
    }

    /** The bars, the keyboard and the web view agree on their room. */
    private fun settle() {
        val view = browser ?: return
        val bars = shell.bars
        val typing = keyboard > 0
        val density = resources.displayMetrics.density
        view.gives = bars?.gives == true || shell.starts
        view.settles = bars?.settles == true && !shell.starts
        view.islands = bars?.islands.orEmpty().takeIf { !shell.starts }.orEmpty().map {
            android.graphics.RectF(((it.x - 4) * density).toFloat(), ((it.y - 4) * density).toFloat(), ((it.x + it.width + 4) * density).toFloat(), ((it.y + it.height + 4) * density).toFloat())
        }
        // TalkBack would find the empty workspace instead of the row below the finger.
        val seen = if (view.gives && view.islands.isEmpty()) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        if (view.importantForAccessibility != seen) view.importantForAccessibility = seen
        // Nor the screens below the first start.
        val lies = if (shell.starts) View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS else View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        if (stage.importantForAccessibility != lies) stage.importantForAccessibility = lies
        // A keyboard of one of our own screens is none of its business.
        val lifted = if (typing && !view.gives) (keyboard * density).toInt() else 0
        // The wide layout knows nothing of the clock and the bar of Android. There it lies between them.
        shell.wide = bars == null && shell.ready && !shell.starts && isWide((root.width - root.paddingLeft - root.paddingRight) / density, root.height / density)
        val edge = if (shell.wide) safe.map { (it * density).toInt() } else listOf(0, 0, 0, 0)
        val room = view.layoutParams as FrameLayout.LayoutParams
        val wants = listOf(edge[3], edge[0], edge[1], maxOf(edge[2], lifted))
        if (wants != listOf(room.leftMargin, room.topMargin, room.rightMargin, room.bottomMargin)) { room.setMargins(wants[0], wants[1], wants[2], wants[3]); view.layoutParams = room }
        // The search lies below the workspace, which is clear there. An artifact would lie above its results.
        artifact.update(view, bars == null || bars.covered || bars.screen == "search" || shell.starts)
        val next = if (shell.wide) listOf(0, 0, 0, 0) else listOf(roomAbove(bars, safe[0].dp).value, safe[1], if (lifted > 0) 0f else roomBelow(bars, safe[2].dp).value, safe[3]).map { Math.round(it) }
        if (next != told && bridge.open) { told = next; bridge.call("safe", "", next) }
    }

    /** Without bars of ours the workspace goes back as in a browser, and at its beginning Android shows what was there before. */
    private fun wide() {
        val view = browser ?: return
        // A menu or a dialog goes first, as with the Escape key. One that doesn't listen to it holds nobody.
        view.evaluateJavascript(TopThing) { open ->
            if (open == "true") escape() else if (view.canGoBack()) view.goBack() else moveTaskToBack(true)
        }
    }

    private fun escape() {
        val view = browser ?: return
        view.requestFocus()
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ESCAPE))
        view.dispatchKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE))
    }

    private fun receive(to: String, body: JsonObject, reply: (Any?, String?) -> Unit) {
        when (to) {
            "hello" -> { told = emptyList(); settle(); reply(true, null) }
            "bars" -> bars(body, reply)
            "capture" -> capture(body, reply)
            "file" -> { share(body); reply(true, null) }
            "open" -> { body["url"].text?.let { visit(this, it.toUri()) }; reply(true, null) }
            "pick" -> pick(body, reply)
            "copy" -> reply(runCatching { getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Based", body["text"].text ?: "")) }.isSuccess, null)
            else -> reply(null, "Unknown request.")
        }
    }

    private fun bars(body: JsonObject, reply: (Any?, String?) -> Unit) {
        when (body["op"].text) {
            "bars" -> {
                val given = body["state"]
                val state = read<BarsState>(given)
                // Not to be read is not the same as none: the workspace tries again, and what stands stays.
                if (state == null && given != null && given !is JsonNull) { reply(null, "Unreadable bars."); return }
                val next = state?.takeIf { it.tabs.isNotEmpty() }
                val look = listOf(shell.look, shell.bars?.plain, shell.starts)
                shell.show(next)
                if (look != listOf(shell.look, shell.bars?.plain, shell.starts)) paint()
                if (next?.gives != true) root.findFocus()?.takeIf { it !== browser && !artifact.owns(it) && next?.screen == null && !shell.starts }?.clearFocus()
                settle()
                reply(true, null)
            }
            // An address of another place, for example "Join" in the calendar.
            "open" -> { body["url"].text?.let { visit(this, it.toUri()) }; reply(true, null) }
            "part" -> {
                val part = body["part"].text ?: ""
                if (shell.store.take(part, body["model"], body["page"].text)) reply(true, null) else reply(null, "Unreadable part.")
                if (part == "start") shell.changed() else if (part == "frame") settle()
            }
            "menu" -> {
                val items = read<List<MenuItem>>(body["items"])
                val at = read<BarsState.Rect>(body["at"])
                if (items.isNullOrEmpty() || at == null) reply(-1, null)
                else { shell.menu?.done?.invoke(-1); shell.menu = Shell.MenuAsk(items, at, once { reply(it, null) }) }
            }
            "confirm" -> {
                val ask = read<Confirm>(body["ask"]) ?: return reply(false, null)
                if (ask.danger) haptics.play(Haptics.Kind.Warning)
                shell.confirm?.done?.invoke(false)
                shell.confirm = Shell.ConfirmAsk(ask) { reply(it, null) }
            }
            "print" -> body["html"].text?.let { html -> paper.print(html, body["title"].text ?: "") { reply(it, null) } } ?: reply(false, null)
            // Without an address the workspace is done with the page. The answer to the first call comes once one is back here:
            // true, or false where the page never opened.
            "signin" -> {
                signed()
                val url = (body["url"].text ?: return reply(true, null)).toUri()
                if (url.scheme?.lowercase() != "https") return reply(false, null)
                signing = { reply(it, null) }
                // Nobody comes back from a browser that isn't there.
                if (!opens(this, url)) signed(false)
            }
            else -> reply(null, "Unknown request.")
        }
    }

    private fun signed(opened: Boolean = true) { signing?.also { signing = null }?.invoke(opened) }

    private fun capture(body: JsonObject, reply: (Any?, String?) -> Unit) {
        val id = body["id"].text?.lowercase()
        when (val op = body["op"].text) {
            // The workspace sends nothing while haptics are off, so a kind that arrives says they are on.
            "feel" -> {
                Haptics.Kind.entries.firstOrNull { it.name.lowercase() == body["kind"].text }?.let { haptics.enabled = true; haptics.play(it) }
                reply(true, null)
            }
            "recording" -> { RecordingService.report(this, body["id"].text ?: "", body["state"].text ?: "", body["seconds"].text?.toDoubleOrNull()?.toInt() ?: 0); reply(true, null) }
            "pair" -> { reply(link ?: "", null); link = null }
            "pending", "read", "done" -> scope.launch {
                val answer = withContext(Dispatchers.IO) {
                    runCatching {
                        val queue = CaptureQueue.of(applicationContext)
                        when (op) {
                            "pending" -> { queue.sweep(); Reader.encodeToJsonElement(queue.pending()) }
                            "read" -> Base64.encodeToString(queue.read(id!!), Base64.NO_WRAP)
                            else -> { queue.done(id!!); true }
                        }
                    }.getOrNull()
                }
                if (answer == null) reply(null, "Inbox unavailable.") else reply(answer, null)
            }
            else -> reply(null, "Invalid request.")
        }
    }

    // Out of the app

    /** A file made by the workspace goes to the share sheet; the copy for it is cleared away at the next one. */
    private fun share(body: JsonObject) {
        val data = body["data"].text
        val name = Routes.fileName(body["name"].text ?: "File")
        if (data == null) { Toast.makeText(this, "Couldn’t export the file.", Toast.LENGTH_LONG).show(); return }
        scope.launch {
            val file = withContext(Dispatchers.IO) { runCatching { keep(name, Base64.decode(data, Base64.DEFAULT)) }.getOrNull() }
            if (file == null || !send(this@MainActivity, file, body["type"].text)) Toast.makeText(this@MainActivity, "Couldn’t export the file.", Toast.LENGTH_LONG).show()
        }
    }

    private fun keep(name: String, data: ByteArray) = keep(this, name, data)

    private fun leave(url: Uri) {
        if (url.scheme == "based") { link = Routes.pairingLink(url.toString()) ?: return; bridge.tell("based:pair") } else visit(this, url)
    }

    private inner class Client(private val host: Host) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = host.answer(request)

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (Routes.isLocal(request.url)) return false
            // Only explicit links leave the app. Never show a remote document in the frame of the bridge.
            if (request.isForMainFrame && request.hasGesture()) leave(request.url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, icon: android.graphics.Bitmap?) { forgetDialogs(); shell.show(null); shell.endStart(); RecordingService.report(this@MainActivity, null, "ended", 0); shell.changed() }
        override fun onPageFinished(view: WebView, url: String) { shell.ready = true; settle() }
        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) { if (request.isForMainFrame) fail() }
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, answer: WebResourceResponse) { if (request.isForMainFrame) fail() }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (view === browser) { forgetDialogs(); bridge.reset(); shell.show(null); RecordingService.report(this@MainActivity, null, "ended", 0); if (crashes.again(SystemClock.elapsedRealtime())) open() else stop() }
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onPermissionRequest(request: PermissionRequest) {
            val needed = needs(request)
            if (!Routes.isLocal(request.origin) || needed == null) { request.deny(); return }
            if (!wish.begin(request)) { request.deny(); return }
            if (ContextCompat.checkSelfPermission(this@MainActivity, needed) == PackageManager.PERMISSION_GRANTED) { wish.finish(); request.grant(request.resources); return }
            sensors.launch(listOfNotNull(needed, if (Build.VERSION.SDK_INT >= 33 && needed == Manifest.permission.RECORD_AUDIO) Manifest.permission.POST_NOTIFICATIONS else null).toTypedArray())
        }

        override fun onPermissionRequestCanceled(request: PermissionRequest) { wish.cancel(request) }

        override fun onShowFileChooser(view: WebView, done: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            if (view !== browser) return false
            val multiple = params.mode == FileChooserParams.MODE_OPEN_MULTIPLE
            val request = FileChoice(multiple) { all -> done.onReceiveValue(if (all.isEmpty()) null else all.toTypedArray()) }
            if (!choice.begin(request)) return false
            return try {
                files.launch(params.createIntent().apply { if (multiple) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true) })
                true
            } catch (_: ActivityNotFoundException) { choice.finish(); false }
        }
    }

    companion object {
        /** Whether a menu, a popover or a dialog lies over the wide workspace. The same one twice in a row doesn't count: it stayed open. */
        private const val TopThing = "(() => { const all = [...document.querySelectorAll('dialog[open], [popover]:popover-open, [role=menu], [role=dialog], .dbui-popover')]" +
            ".filter(x => !x.matches('[role=tooltip], [role=status], [role=alert]') && !x.querySelector(':scope > [role=status], :scope > [role=alert]') && x.getClientRects().length);" +
            "const top = all.at(-1), last = window.__basedBack; window.__basedBack = top && [top, Date.now()];" +
            "return !!top && !(last && last[0] === top && Date.now() - last[1] < 2000) })()"

        fun visit(context: Context, url: Uri) { opens(context, url) }
        /** The same. False when no app took it. */
        fun opens(context: Context, url: Uri): Boolean {
            if (url.scheme?.lowercase() !in setOf("https", "http", "mailto", "tel")) return false
            try { context.startActivity(Intent(if (url.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return true }
            catch (_: ActivityNotFoundException) { Toast.makeText(context, "No app can open this link.", Toast.LENGTH_SHORT).show(); return false }
        }

        /** Older copies than an hour have been taken by whoever wanted them. */
        fun keep(context: Context, name: String, data: ByteArray): File {
            val out = File(context.cacheDir, "out")
            out.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > 3_600_000 }?.forEach { it.deleteRecursively() }
            val folder = File(out, UUID.randomUUID().toString()).apply { mkdirs() }
            return File(folder, Routes.fileName(name)).apply { writeBytes(data) }
        }

        /** Opens the share sheet with a file. `view`: shows it in the app for its kind instead. */
        fun send(context: Context, file: File, type: String?, view: Boolean = false): Boolean {
            val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
            val mime = type?.takeIf { it.isNotBlank() } ?: android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "application/octet-stream"
            val intent = if (view) Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime) else Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
            intent.clipData = android.content.ClipData.newRawUri(file.name, uri)
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            return try { context.startActivity(Intent.createChooser(intent, file.name).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)); true } catch (_: ActivityNotFoundException) { false }
        }
    }
}
