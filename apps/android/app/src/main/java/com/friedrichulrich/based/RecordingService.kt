// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Shows a running voice note as a notification and keeps the microphone while another app is in front. The workspace is the
 * only source of truth: it reports "live", "paused" and "ended"; nothing here records or stores sound.
 */
class RecordingService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, id: Int): Int {
        if (intent?.action == STOP) { stop?.invoke(); return START_NOT_STICKY }
        val seconds = intent?.getIntExtra("seconds", 0) ?: 0
        val paused = intent?.getBooleanExtra("paused", false) ?: false
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Recording", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val end = PendingIntent.getService(this, 1, Intent(this, RecordingService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val note: Notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.mark).setContentTitle(if (paused) "Recording paused" else "Recording")
            .setContentText("%d:%02d".format(seconds / 60, seconds % 60).takeIf { paused }).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open)
            .setUsesChronometer(!paused).setShowWhen(!paused).setWhen(System.currentTimeMillis() - seconds * 1000L).setCategory(NotificationCompat.CATEGORY_SERVICE)
            .addAction(0, "Stop", end).build()
        try { ServiceCompat.startForeground(this, 7, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) }
        // Without the permission or from behind another app Android refuses. The recording itself goes on.
        catch (_: RuntimeException) { stopSelf() }
        return START_NOT_STICKY
    }

    companion object {
        private const val CHANNEL = "recording"
        private const val STOP = "stop"
        /** Asks the workspace to stop. It saves the note and reports "ended", which takes the notification away. */
        var stop: (() -> Unit)? = null

        fun report(context: Context, state: String, seconds: Int) {
            val service = Intent(context, RecordingService::class.java)
            if (state != "live" && state != "paused") { context.stopService(service); return }
            service.putExtra("seconds", seconds.coerceIn(0, 86_400)).putExtra("paused", state == "paused")
            runCatching { ContextCompat.startForegroundService(context, service) }
        }
    }
}
