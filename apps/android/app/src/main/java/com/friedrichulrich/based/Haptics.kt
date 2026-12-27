// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings

/** What a finger feels, nothing without a context. The workspace names the kind (packages/ui/src/native/feel.ts), the bars of the app use the same. */
class Haptics(private val context: Context?) {
    enum class Kind { Selection, Soft, Light, Medium, Success, Warning, Error }

    /** Settings > Phone > Haptics. The switch of Android itself applies on top. */
    var enabled = true
    private var last = 0L
    private val motor: Vibrator? =
        if (context == null) null else if (Build.VERSION.SDK_INT >= 31) (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        else @Suppress("DEPRECATION") (context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator)

    fun play(kind: Kind) {
        if (context == null) return
        val now = SystemClock.uptimeMillis()
        // Ticks closer than this blur into a buzz. An outcome is never dropped.
        if (!enabled || motor?.hasVibrator() != true || (now - last < 50 && kind < Kind.Success)) return
        @Suppress("DEPRECATION")
        if (Settings.System.getInt(context.contentResolver, Settings.System.HAPTIC_FEEDBACK_ENABLED, 1) == 0) return
        last = now
        runCatching { motor?.vibrate(effect(kind)) }
    }

    private fun effect(kind: Kind): VibrationEffect {
        if (Build.VERSION.SDK_INT >= 29) when (kind) {
            Kind.Selection, Kind.Soft -> return VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK)
            Kind.Light -> return VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK)
            Kind.Medium -> return VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK)
            else -> {}
        }
        return when (kind) {
            Kind.Selection, Kind.Soft -> VibrationEffect.createOneShot(10, 60)
            Kind.Light -> VibrationEffect.createOneShot(12, 110)
            Kind.Medium -> VibrationEffect.createOneShot(18, 180)
            Kind.Success -> VibrationEffect.createWaveform(longArrayOf(0, 14, 90, 20), intArrayOf(0, 110, 0, 190), -1)
            Kind.Warning -> VibrationEffect.createWaveform(longArrayOf(0, 22, 110, 14), intArrayOf(0, 190, 0, 110), -1)
            Kind.Error -> VibrationEffect.createWaveform(longArrayOf(0, 18, 60, 18, 60, 26), intArrayOf(0, 160, 0, 160, 0, 220), -1)
        }
    }
}
