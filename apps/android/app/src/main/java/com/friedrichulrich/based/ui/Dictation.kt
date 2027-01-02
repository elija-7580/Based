// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.inputmethod.InputMethodManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.friedrichulrich.based.BuildConfig
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.RecordingService
import com.friedrichulrich.based.Shell
import com.friedrichulrich.based.model.DictatedText
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Speaking instead of typing: what is said appears in the field while one speaks. Android does the listening, on the phone
 *  itself where it can. Nothing is stored, and nothing is sent before "Send". Main thread only. */
@Stable
class Dictation(private val context: Context, private val scope: CoroutineScope) {
    var on by mutableStateOf(false)
        private set
    /** Words may still come: from the start until the last one is there, also after the button ended it. */
    var open by mutableStateOf(false)
        private set
    /** Why it does not listen. `locked`: only the settings of Android help. */
    var fault by mutableStateOf<String?>(null)
        private set
    var locked by mutableStateOf(false)
        private set

    private var words = DictatedText("")
    /** What it put into the field last. Anything else there was written by hand. */
    private var wrote: String? = null
    private var put: ((String, Int) -> Unit)? = null
    private var ear: SpeechRecognizer? = null
    /** Listens on the phone itself. Its languages have to be loaded first; without them the usual one takes over. */
    private var near = false
    private var clock: Job? = null
    /** Every start has a number. What an earlier one still says does not count. */
    private var turn = 0
    private var heard = 0L
    private var failures = 0

    /** Starts at the hand, or ends and keeps what was said. The microphone is allowed by now. */
    fun toggle(text: String, at: Int, put: (String, Int) -> Unit) {
        if (on) { finish(); return }
        stop()
        fault = null
        locked = false
        if (RecordingService.on) { fail("A recording is running. Stop it to dictate."); return }
        words = DictatedText(text, at)
        wrote = text
        this.put = put
        on = true
        open = true
        heard = SystemClock.uptimeMillis()
        failures = 0
        rehearsed(context)?.let { rehearse(it); return }
        near = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        if (!near && !SpeechRecognizer.isRecognitionAvailable(context)) { fail("This phone has no speech recognition. Install one, such as Speech Recognition & Synthesis from Google."); return }
        listen()
    }

    /** The field changed. Written by hand or by the workspace: the hand has it from now on. */
    fun changed(text: String) { if (wrote != null && text != wrote) stop() }

    fun refused() { stop(); fail("Based may not use the microphone. Allow it in the settings of Android.", true) }

    /** Ends at once. What stands in the field stays, words still on their way don't come any more. */
    fun stop() {
        turn++
        on = false
        open = false
        wrote = null
        put = null
        clock?.cancel()
        clock = null
        ear?.let { runCatching { it.destroy() } }
        ear = null
    }

    /** No more is listened to, but the last words may still arrive. */
    private fun finish() {
        val now = ear
        if (now == null) { stop(); return }
        on = false
        runCatching { now.stopListening() }
        clock?.cancel()
        clock = scope.launch { delay(1500); stop() }
    }

    private fun fail(message: String, locked: Boolean = false) {
        stop()
        fault = message
        this.locked = locked
    }

    private fun listen() {
        val mine = ++turn
        val now = ear ?: runCatching {
            if (near && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context)
        }.getOrNull()?.also { ear = it }
        if (now == null) { fail("The microphone didn’t start. Try again."); return }
        now.setRecognitionListener(object : RecognitionListener {
            private fun take(result: Bundle?) {
                val text = result?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                if (!text.isNullOrBlank()) say(text)
            }
            override fun onPartialResults(result: Bundle?) { if (mine == turn) take(result) }
            override fun onResults(result: Bundle?) { if (mine == turn) { take(result); next() } }
            override fun onError(error: Int) { if (mine == turn) trouble(error) }
            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() { if (mine == turn) heard = SystemClock.uptimeMillis() }
            override fun onRmsChanged(level: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(type: Int, params: Bundle?) {}
        })
        val wish = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true).putExtra(RecognizerIntent.EXTRA_LANGUAGE, language()).putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        if (Build.VERSION.SDK_INT >= 33) wish.putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
        runCatching { now.startListening(wish) }.onFailure { fail("The microphone didn’t start. Try again.") }
    }

    /** The language of the keyboard, else that of the phone. */
    private fun language(): String {
        val keys = runCatching { context.getSystemService(InputMethodManager::class.java).currentInputMethodSubtype?.languageTag }.getOrNull()
        return if (keys.isNullOrEmpty()) Locale.getDefault().toLanguageTag() else keys
    }

    private fun say(text: String) {
        failures = 0
        heard = SystemClock.uptimeMillis()
        words.hear(text)
        val now = words.text
        if (now == wrote) return
        wrote = now
        put?.invoke(now, words.hand)
    }

    /** Android ends after every sentence. Whoever goes on speaking is listened to again. */
    private fun next() {
        words.keep()
        if (!on || SystemClock.uptimeMillis() - heard > SILENCE) stop() else listen()
    }

    private fun trouble(error: Int) {
        if (!on) { stop(); return }
        when (error) {
            // A pause and no fault.
            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> next()
            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> refused()
            else -> {
                val unknown = Build.VERSION.SDK_INT >= 31 && (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
                if (near && SpeechRecognizer.isRecognitionAvailable(context)) {
                    near = false
                } else if (unknown) {
                    fail("This phone can’t dictate in ${Locale.forLanguageTag(language()).getDisplayLanguage(Locale.ENGLISH)} yet. Load the language in the voice input settings of Android.")
                    return
                } else if (++failures > 2) {
                    fail(if (error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT) "Dictation needs a connection. Check it and try again." else "Dictation stopped. Try again.")
                    return
                }
                words.keep()
                ear?.let { runCatching { it.destroy() } }
                ear = null
                // What just ended still holds the microphone for a moment.
                val mine = ++turn
                clock?.cancel()
                clock = scope.launch { delay(300); if (mine == turn && on) listen() }
            }
        }
    }

    /** The emulator hears nothing. UI tests say here what was spoken, only in debug builds. */
    private fun rehearse(said: String) {
        val mine = turn
        clock = scope.launch {
            var so = ""
            for (word in said.split(" ")) {
                delay(120)
                if (mine != turn) return@launch
                so = (so + " " + word).trim()
                say(so)
            }
        }
    }

    companion object {
        /** Nobody spoke for this long: it stops by itself. Android gives a tone at each new start, so not too long. */
        private const val SILENCE = 10_000L
        fun rehearsed(context: Context): String? = if (BuildConfig.DEBUG) (context as? Activity)?.intent?.getStringExtra("speech") else null
    }
}

/** Belongs to one field and ends with it, in the background, and when a recording takes the microphone. */
@Composable
fun rememberDictation(shell: Shell, line: ChatLine): Dictation = rememberDictation(shell, line.text)

/** `text` is what stands in the field now. */
@Composable
fun rememberDictation(shell: Shell, text: String): Dictation {
    val scope = rememberCoroutineScope()
    val dictation = remember { Dictation(shell.context, scope) }
    DisposableEffect(dictation) {
        val app = shell.context.applicationContext as Application
        val watch = object : Application.ActivityLifecycleCallbacks {
            override fun onActivityStopped(activity: Activity) = dictation.stop()
            override fun onActivityCreated(activity: Activity, state: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {}
            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        }
        app.registerActivityLifecycleCallbacks(watch)
        onDispose { app.unregisterActivityLifecycleCallbacks(watch); dictation.stop() }
    }
    LaunchedEffect(text) { dictation.changed(text) }
    LaunchedEffect(RecordingService.on) { if (RecordingService.on) dictation.stop() }
    return dictation
}

/** The microphone at a field one writes in. */
@Composable
fun DictateButton(shell: Shell, dictation: Dictation, line: ChatLine, enabled: Boolean, start: () -> Unit = {}, typed: (String, Int) -> Unit) =
    DictateButton(shell, dictation, { line.text to line.hand }, enabled, start) { text, hand -> line.dictate(text, hand, typed) }

/** `now` is the text of the field and where the hand is, `put` gets both as they are after every word. */
@Composable
fun DictateButton(shell: Shell, dictation: Dictation, now: () -> Pair<String, Int>, enabled: Boolean, start: () -> Unit = {}, put: (String, Int) -> Unit) {
    val context = shell.context
    val go = { start(); val (text, at) = now(); dictation.toggle(text, at, put) }
    val allowed = rememberLauncherForActivityResult(RequestPermission()) { if (it) go() else dictation.refused() }
    Box(Modifier.size(Finger).press(enabled) {
        shell.haptics.play(if (dictation.on) Haptics.Kind.Soft else Haptics.Kind.Medium)
        val may = Dictation.rehearsed(context) != null || ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (dictation.on || may) go() else allowed.launch(Manifest.permission.RECORD_AUDIO)
    }.semantics { contentDescription = if (dictation.on) "Stop dictating" else "Dictate"; if (dictation.open && !dictation.on) stateDescription = "Finishing"; testTag = "dictate" }.alpha(if (enabled) 1f else 0.4f), Alignment.Center) {
        Box(Modifier.size(36.dp).background(if (dictation.on) palette.danger else Color.Transparent, CircleShape), Alignment.Center) {
            SignView("mic", size = 21.dp, color = if (dictation.on) palette.ground else palette.text)
        }
    }
}

/** Why nothing is heard, above the field. */
@Composable
fun DictateFault(shell: Shell, dictation: Dictation) {
    val fault = dictation.fault ?: return
    Refusal(shell, fault, dictation.locked, Modifier.padding(horizontal = 6.dp).semantics { testTag = "dictate-fault" })
}

/** What doesn't work, read out as it appears. `locked`: Android asks no more, so the way leads to its settings. */
@Composable
internal fun Refusal(shell: Shell, fault: String, locked: Boolean, modifier: Modifier = Modifier) {
    Column(modifier) {
        Words(fault, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, Type.foot, palette.danger)
        if (locked) TextButton("Open settings", Modifier.offset((-8).dp), style = Type.foot.semi()) {
            shell.haptics.play(Haptics.Kind.Soft)
            runCatching { shell.context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", shell.context.packageName, null))) }
        }
    }
}
