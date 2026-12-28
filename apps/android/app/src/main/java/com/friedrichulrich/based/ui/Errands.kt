// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.textclassifier.TextClassificationManager
import android.view.textclassifier.TextLanguage
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.friedrichulrich.based.Haptics
import com.friedrichulrich.based.RecordingService
import com.friedrichulrich.based.text
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** What the workspace asks the phone to do after a tap: put a text into the clipboard, share it, read it aloud. */
fun JsonElement?.errand(name: String): String? = (this as? JsonObject)?.get(name).text

fun copy(context: Context, haptics: Haptics, text: String) {
    // Android refuses what is longer than about half a million letters.
    val done = runCatching { context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Based", text)) }.isSuccess
    haptics.play(if (done) Haptics.Kind.Success else Haptics.Kind.Error)
}

fun share(context: Context, text: String) =
    context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))

/** Reads an answer aloud with the voice of the system. A second tap stops it. */
@Stable
class Speaker(private val context: Context, private val scope: CoroutineScope) {
    /** The message being read. */
    var reading by mutableStateOf<String?>(null)
        private set
    private var voice: TextToSpeech? = null
    /** The voice takes a moment to come. Until then `words` waits, always the last ones wished for. */
    private var ready = false
    private var words = ""
    private var start: Job? = null
    private var wish = 0

    /** Before the workspace is asked for the words: they come later, and by then something else may be wished for. */
    fun ask(): Int = ++wish

    /** False: something records, and the voice would be on it. */
    fun read(text: String, of: String, wish: Int): Boolean {
        if (wish != this.wish) return true
        if (RecordingService.on) return false
        stop()
        if (text.isBlank()) return true
        reading = of
        words = text
        val now = voice
        if (now != null) { if (ready) speak(now, text); return true }
        voice = TextToSpeech(context.applicationContext) { state ->
            scope.launch {
                ready = state == TextToSpeech.SUCCESS
                if (!ready) { close(); return@launch }
                voice?.let { if (reading != null) speak(it, words) }
            }
        }
        return true
    }

    private fun speak(voice: TextToSpeech, text: String) {
        val of = reading ?: return
        voice.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) {}
            override fun onDone(id: String) { if (id == "$of/end") end(of) }
            @Deprecated("Deprecated in Java") override fun onError(id: String) = end(of)
        })
        start = scope.launch {
            val language = withContext(Dispatchers.Default) { language(text) }
            voice.language = language?.takeIf { voice.isLanguageAvailable(it) >= TextToSpeech.LANG_AVAILABLE } ?: Locale.getDefault()
            // The system refuses very long texts, so they go in pieces that end with a line or a word.
            val parts = ArrayList<String>()
            var rest = text
            val most = minOf(3000, TextToSpeech.getMaxSpeechInputLength() - 1)
            while (rest.length > most) {
                val at = rest.lastIndexOf('\n', most).takeIf { it > most / 2 } ?: rest.lastIndexOf(' ', most).takeIf { it > 0 } ?: most
                parts.add(rest.take(at)); rest = rest.drop(at)
            }
            parts.add(rest)
            // A recording may have begun meanwhile.
            if (RecordingService.on) { end(of); return@launch }
            val taken = parts.indices.all { index -> voice.speak(parts[index], if (index == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, if (index == parts.lastIndex) "$of/end" else "$of/$index") == TextToSpeech.SUCCESS }
            if (!taken) end(of)
        }
    }

    private fun language(text: String): Locale? {
        if (Build.VERSION.SDK_INT < 29) return null
        val found = runCatching { context.getSystemService(TextClassificationManager::class.java).textClassifier.detectLanguage(TextLanguage.Request.Builder(text.take(400)).build()) }.getOrNull() ?: return null
        return if (found.localeHypothesisCount > 0) found.getLocale(0).toLocale() else null
    }

    private fun end(of: String) { scope.launch { if (reading == of) reading = null } }

    fun stop() { wish++; start?.cancel(); reading = null; voice?.stop() }
    fun close() { stop(); voice?.shutdown(); voice = null; ready = false }
}
