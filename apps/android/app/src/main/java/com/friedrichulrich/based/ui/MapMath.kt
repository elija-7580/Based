// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

import com.friedrichulrich.based.model.PlacesModel
import java.util.Locale
import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sinh
import kotlin.math.tan

// The map without a foreign server, with the rules of the one in the browser (packages/database-ui/src/map/geo.ts). The world is
// a square from 0 to 1, 0/0 is 180° west and 85.05° north. Sizes are in dp, as the workspace counts them.

private const val TILE = 256.0
private const val MAX_LAT = 85.05112878
private const val MAX_ZOOM = 18.0

internal fun mapX(lon: Double) = (lon + 180) / 360
internal fun mapY(lat: Double) = 0.5 - ln(tan(PI / 4 + Math.toRadians(lat.coerceIn(-MAX_LAT, MAX_LAT)) / 2)) / (2 * PI)
internal fun mapLat(y: Double) = Math.toDegrees(atan(sinh(PI * (1 - 2 * y))))

/** What is to be seen: the middle and how near. The whole world is `world` wide. */
internal data class MapView(val x: Double, val y: Double, val zoom: Double) {
    val world: Double get() = TILE * 2.0.pow(zoom)

    /** Never beyond the poles, sideways around the world. */
    fun kept(width: Double, height: Double): MapView {
        val near = zoom.coerceIn(log2(maxOf(1.0, height) / TILE).coerceIn(0.0, MAX_ZOOM), MAX_ZOOM)
        val half = height / 2 / (TILE * 2.0.pow(near))
        return MapView(((x % 1) + 1) % 1, if (half >= 0.5) 0.5 else y.coerceIn(half, 1 - half), near)
    }

    /** Moved by the hand, and nearer or further around the place under it. */
    fun moved(dx: Double, dy: Double, nearer: Double, atX: Double, atY: Double, width: Double, height: Double): MapView {
        val held = MapView(x - dx / world, y - dy / world, zoom).kept(width, height)
        val next = held.copy(zoom = zoom + nearer).kept(width, height)
        if (next.zoom == held.zoom) return held
        val (aside, below) = atX - width / 2 to atY - height / 2
        return MapView(held.x + aside / held.world - aside / next.world, held.y + below / held.world - below / next.world, next.zoom).kept(width, height)
    }

    /** Where a point of the world stands from the left, the shortest way around the world. */
    fun left(of: Double, width: Double): Double {
        var way = of - x
        if (way > 0.5) way -= 1 else if (way < -0.5) way += 1
        return width / 2 + way * world
    }
    fun top(of: Double, height: Double): Double = height / 2 + (of - y) * world

    /** Part of the way to another one. */
    fun toward(to: MapView, part: Double): MapView {
        var way = to.x - x
        if (way > 0.5) way -= 1 else if (way < -0.5) way += 1
        return if (part >= 1) to else MapView(x + way * part, y + (to.y - y) * part, zoom + (to.zoom - zoom) * part)
    }

    /** What the workspace asks for: middle, latitudes and longitudes in sight. */
    fun region(width: Double, height: Double): List<Double> {
        val half = height / 2 / world
        return listOf(mapLat(y), x * 360 - 180, minOf(170.0, mapLat(maxOf(0.0, y - half)) - mapLat(minOf(1.0, y + half))), minOf(360.0, width / world * 360))
    }

    companion object {
        /** All of the wanted region is in sight. Numbers outside of the world are brought back into it. */
        fun of(fit: PlacesModel.Fit, width: Double, height: Double): MapView {
            val lat = fit.lat.coerceIn(-85.0, 85.0)
            val high = fit.latSpan.coerceIn(0.0005, 150.0) / 2
            val tall = mapY(lat - high) - mapY(lat + high)
            val zoom = minOf(log2(width * 360 / fit.lonSpan.coerceIn(0.0005, 340.0) / TILE), log2(height / tall / TILE))
            return MapView(mapX(fit.lon.coerceIn(-180.0, 180.0)), mapY(lat), zoom).kept(width, height)
        }
    }
}

/** A coast as points of the world, x and y in turn. One that crosses the date line goes on beyond the edge instead of jumping back. */
internal class Ring(val points: DoubleArray) {
    val left = points.filterIndexed { at, _ -> at % 2 == 0 }.min()
    val right = points.filterIndexed { at, _ -> at % 2 == 0 }.max()
    val top = points.filterIndexed { at, _ -> at % 2 == 1 }.min()
    val bottom = points.filterIndexed { at, _ -> at % 2 == 1 }.max()

    /** The part of it inside of a frame. Points far outside would be more than a drawing can hold when one looks closely. */
    fun cut(from: Double, to: Double, above: Double, below: Double): DoubleArray {
        if (left > to || right < from || top > below || bottom < above) return DoubleArray(0)
        if (left >= from && right <= to && top >= above && bottom <= below) return points
        return points.side(0, from, 1).side(0, to, -1).side(1, above, 1).side(1, below, -1)
    }
}

/** What lies on one side of a line: `axis` 0 is x, `sign` 1 keeps what is larger. */
private fun DoubleArray.side(axis: Int, edge: Double, sign: Int): DoubleArray {
    if (isEmpty()) return this
    val kept = ArrayList<Double>(size)
    var (px, py) = this[size - 2] to this[size - 1]
    var inside = ((if (axis == 0) px else py) - edge) * sign >= 0
    for (at in indices step 2) {
        val x = this[at]
        val y = this[at + 1]
        val here = ((if (axis == 0) x else y) - edge) * sign >= 0
        if (here != inside) {
            val part = if (axis == 0) (edge - px) / (x - px) else (edge - py) / (y - py)
            kept.add(px + (x - px) * part); kept.add(py + (y - py) * part)
        }
        if (here) { kept.add(x); kept.add(y) }
        px = x; py = y; inside = here
    }
    return kept.toDoubleArray()
}

/** Reads assets/land.txt (apps/android/land.mjs): a ring per line, in hundredths of a degree. */
internal fun readLand(text: String): List<Ring> = text.lineSequence().filter { it.isNotBlank() && it[0] != '#' }.map { line ->
    val numbers = line.trim().split(' ').map { it.toDouble() / 100 }
    var before = numbers[0]
    Ring(DoubleArray(numbers.size / 2 * 2) { at ->
        if (at % 2 == 1) mapY(numbers[at]) else {
            var lon = numbers[at]
            while (lon - before > 180) lon -= 360
            while (before - lon > 180) lon += 360
            before = lon
            mapX(lon)
        }
    })
}.toList()

/** Degrees between two lines of the net, about two to four of them in sight. */
internal fun netStep(world: Double): Double = listOf(30.0, 15.0, 10.0, 5.0, 2.0, 1.0, 0.5, 0.25, 0.1).firstOrNull { it <= 512 / world * 360 / 2 } ?: 0.1

/** "1.2K", "12K" or "1M" for many pages at one place. */
internal fun shortCount(count: Int): String {
    var some = count.toDouble()
    var unit = 0
    while (unit < 3 && some.roundToInt() > 999) { some /= 1000; unit++ }
    return (if (unit > 0 && some < 9.95) String.format(Locale.US, "%.1f", some).removeSuffix(".0") else some.roundToInt().toString()) + listOf("", "K", "M", "B")[unit]
}
