// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.IBinder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri

/**
 * Shows a running voice note as a notification and keeps the microphone while another app is in front. The workspace is the
 * only source of truth: it reports "live", "paused" and "ended"; nothing here records or stores sound.
 */
class RecordingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        if (intent?.action == STOP) { stop?.invoke(intent.getStringExtra(ID) ?: ""); return START_NOT_STICKY }
        asked = false
        val (seconds, paused) = last ?: (0 to false)
        try { ServiceCompat.startForeground(this, NOTE, note(this, seconds, paused), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE); front = true }
        // Without the permission or from behind another app Android refuses. The recording itself goes on.
        catch (_: RuntimeException) { if (!front) stopSelf() }
        // It ended before the service stood. Only now may it go: Android ends an app whose service leaves without having stood.
        if (last == null) { front = false; ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE); stopSelf() }
        return START_NOT_STICKY
    }

    override fun onDestroy() { front = false; asked = false; super.onDestroy() }

    companion object {
        private const val CHANNEL = "recording"
        private const val STOP = "stop"
        private const val NOTE = 7
        private const val ID = "id"
        /** Asks the workspace to stop this recording. It saves the note and reports "ended", which takes the notification away. */
        var stop: ((String) -> Unit)? = null
        /** Something records or waits to go on. Whatever else sounds would be on it. */
        var on by mutableStateOf(false)
            private set
        /** The recording that runs, as the workspace named it. */
        private var current: String? = null
        /** What the workspace said last: seconds, and whether it is paused. Null: nothing is recorded. */
        private var last: Pair<Int, Boolean>? = null
        /** The start is on its way to the service. */
        private var asked = false
        private var front = false

        /** Without an `id` whatever runs is over: its page is gone. */
        fun report(context: Context, id: String?, state: String, seconds: Int) {
            val service = Intent(context, RecordingService::class.java)
            if (state != "live" && state != "paused") {
                // The end of an earlier recording is not the end of the one that runs now.
                if (id != null && current != null && current != id) return
                current = null
                on = false
                last = null
                if (!asked) { front = false; context.stopService(service) }
                return
            }
            val now = seconds.coerceIn(0, 86_400) to (state == "paused")
            last = now
            current = id
            on = true
            if (asked) return
            // It stands already: only its text changes. A second start could be refused from behind another app.
            if (front) { context.getSystemService(NotificationManager::class.java).notify(NOTE, note(context, now.first, now.second)); return }
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) return
            asked = runCatching { ContextCompat.startForegroundService(context, service) }.isSuccess
        }

        private fun note(context: Context, seconds: Int, paused: Boolean): Notification {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW))
            val open = PendingIntent.getActivity(context, 0, Intent(context, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
            val end = PendingIntent.getService(context, 1, Intent(context, RecordingService::class.java).setAction(STOP).setData("based:recording/${Uri.encode(current.orEmpty())}".toUri()).putExtra(ID, current), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            return NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.mark).setContentTitle(if (paused) "Recording paused" else "Recording")
                .setContentText("%d:%02d".format(seconds / 60, seconds % 60).takeIf { paused }).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open)
                .setUsesChronometer(!paused).setShowWhen(!paused).setWhen(System.currentTimeMillis() - seconds * 1000L).setCategory(NotificationCompat.CATEGORY_SERVICE)
                .addAction(0, "Stop", end).build()
        }
    }
}
