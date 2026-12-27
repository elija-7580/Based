// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.model

import kotlin.math.abs

/** The squares of a QR code (ISO 18004): bytes as UTF-8, error correction M as on the iPhone. Android draws none itself, and
 *  what stands in it, an invitation or a key, must not leave the phone. */
class QrCode private constructor(val size: Int, private val dark: Array<BooleanArray>) {
    fun dark(x: Int, y: Int) = dark[y][x]

    companion object {
        /** By version, from 1: how many bytes repair one block, and into how many blocks everything is divided. */
        private val Repair = intArrayOf(10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26) + IntArray(19) { 28 }
        private val Blocks = intArrayOf(1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49)

        /** Null when it is empty or too long for any code. `mask` only for tests: otherwise the one that is read best. */
        fun of(text: String, mask: Int? = null): QrCode? {
            val bytes = text.toByteArray()
            if (bytes.isEmpty()) return null
            val version = (1..40).firstOrNull { 4 + lengthBits(it) + bytes.size * 8 <= room(it) * 8 } ?: return null
            val words = woven(version, packed(bytes, version))
            if (mask != null) return drawn(version, words, mask)
            return (0..7).map { drawn(version, words, it) }.minBy { it.flaws() }
        }

        private fun lengthBits(version: Int) = if (version < 10) 8 else 16
        private fun marks(version: Int): IntArray {
            if (version == 1) return IntArray(0)
            val count = version / 7 + 2
            val step = if (version == 32) 26 else (version * 4 + count * 2 + 1) / (count * 2 - 2) * 2
            return IntArray(count) { if (it == 0) 6 else version * 4 + 10 - (count - 1 - it) * step }
        }
        /** All bytes of a version, with those that repair. */
        private fun all(version: Int): Int {
            var bits = (16 * version + 128) * version + 64
            if (version > 1) { val count = version / 7 + 2; bits -= (25 * count - 10) * count - 55 }
            if (version > 6) bits -= 36
            return bits / 8
        }
        private fun room(version: Int) = all(version) - Repair[version - 1] * Blocks[version - 1]

        private fun packed(bytes: ByteArray, version: Int): IntArray {
            val made = IntArray(room(version))
            var at = 0
            fun put(value: Int, count: Int) { for (bit in count - 1 downTo 0) { if (value shr bit and 1 == 1) made[at / 8] = made[at / 8] or (0x80 shr at % 8); at++ } }
            put(4, 4)
            put(bytes.size, lengthBits(version))
            bytes.forEach { put(it.toInt() and 0xFF, 8) }
            // The end is four empty bits, as far as there is room. What is left is filled by turns.
            var next = (at + minOf(4, made.size * 8 - at) + 7) / 8
            var turn = false
            while (next < made.size) { made[next++] = if (turn) 0x11 else 0xEC; turn = !turn }
            return made
        }

        private fun times(a: Int, b: Int): Int { var z = 0; for (bit in 7 downTo 0) { z = z shl 1 xor (z ushr 7) * 0x11D; z = z xor (b ushr bit and 1) * a }; return z }

        private fun repair(data: IntArray, count: Int): IntArray {
            val by = IntArray(count).also { it[count - 1] = 1 }
            var root = 1
            repeat(count) {
                for (at in 0 until count) { by[at] = times(by[at], root); if (at + 1 < count) by[at] = by[at] xor by[at + 1] }
                root = times(root, 2)
            }
            val rest = IntArray(count)
            for (word in data) {
                val first = word xor rest[0]
                rest.copyInto(rest, 0, 1)
                rest[count - 1] = 0
                for (at in 0 until count) rest[at] = rest[at] xor times(by[at], first)
            }
            return rest
        }

        /** One byte of every block after the other, so a stain doesn't take a whole one. */
        private fun woven(version: Int, data: IntArray): IntArray {
            val count = Blocks[version - 1]
            val short = data.size / count
            val longFrom = count - data.size % count
            var from = 0
            val parts = List(count) { at -> val to = from + short + if (at >= longFrom) 1 else 0; data.copyOfRange(from, to).also { from = to } }
            val mends = parts.map { repair(it, Repair[version - 1]) }
            return ((0..short).flatMap { at -> parts.mapNotNull { it.getOrNull(at) } } + (0 until Repair[version - 1]).flatMap { at -> mends.map { it[at] } }).toIntArray()
        }

        private fun drawn(version: Int, words: IntArray, mask: Int): QrCode {
            val size = version * 4 + 17
            val dark = Array(size) { BooleanArray(size) }
            val fixed = Array(size) { BooleanArray(size) }
            fun set(x: Int, y: Int, on: Boolean) { if (x in 0 until size && y in 0 until size) { dark[y][x] = on; fixed[y][x] = true } }
            for (at in 0 until size) { set(6, at, at % 2 == 0); set(at, 6, at % 2 == 0) }
            for ((x, y) in listOf(3 to 3, size - 4 to 3, 3 to size - 4)) for (dy in -4..4) for (dx in -4..4) { val far = maxOf(abs(dx), abs(dy)); set(x + dx, y + dy, far != 2 && far != 4) }
            val marks = marks(version)
            for (y in marks) for (x in marks) if (!(x == 6 && y == 6 || x == 6 && y == size - 7 || x == size - 7 && y == 6)) for (dy in -2..2) for (dx in -2..2) set(x + dx, y + dy, maxOf(abs(dx), abs(dy)) != 1)
            // Which mask, twice. Level M is written as 0.
            var rest = mask
            repeat(10) { rest = rest shl 1 xor (rest ushr 9) * 0x537 }
            val format = (mask shl 10 or rest) xor 0x5412
            for (at in 0..14) {
                val on = format ushr at and 1 == 1
                if (at < 6) set(8, at, on) else if (at < 8) set(8, at + 1, on) else if (at == 8) set(7, 8, on) else set(14 - at, 8, on)
                if (at < 8) set(size - 1 - at, 8, on) else set(8, size - 15 + at, on)
            }
            set(8, size - 8, true)
            if (version > 6) {
                var more = version
                repeat(12) { more = more shl 1 xor (more ushr 11) * 0x1F25 }
                val bits = version shl 12 or more
                for (at in 0..17) { val on = bits ushr at and 1 == 1; set(size - 11 + at % 3, at / 3, on); set(at / 3, size - 11 + at % 3, on) }
            }
            // From the lower right in pairs of columns, up and down by turns, around the line at the left.
            var at = 0
            var up = true
            var right = size - 1
            while (right > 0) {
                if (right == 6) right--
                for (step in 0 until size) for (x in right downTo right - 1) {
                    val y = if (up) size - 1 - step else step
                    if (fixed[y][x]) continue
                    val on = at < words.size * 8 && words[at / 8] ushr (7 - at % 8) and 1 == 1
                    at++
                    dark[y][x] = on xor masked(mask, x, y)
                }
                up = !up
                right -= 2
            }
            return QrCode(size, dark)
        }

        private fun masked(mask: Int, x: Int, y: Int) = when (mask) {
            0 -> (x + y) % 2; 1 -> y % 2; 2 -> x % 3; 3 -> (x + y) % 3; 4 -> (x / 3 + y / 2) % 2
            5 -> x * y % 2 + x * y % 3; 6 -> (x * y % 2 + x * y % 3) % 2; else -> ((x + y) % 2 + x * y % 3) % 2
        } == 0
    }

    /** How hard it is to read: long runs, fields of one colour, what looks like a corner, too much of one colour. */
    private fun flaws(): Int {
        var sum = 0
        for (turned in listOf(false, true)) for (a in 0 until size) {
            fun on(b: Int) = if (b !in 0 until size) false else if (turned) dark[b][a] else dark[a][b]
            var run = 1
            for (b in 1..size) if (b < size && on(b) == on(b - 1)) run++ else { if (run >= 5) sum += run - 2; run = 1 }
            for (b in 0..size - 7) if (on(b) && !on(b + 1) && on(b + 2) && on(b + 3) && on(b + 4) && !on(b + 5) && on(b + 6)) {
                if ((1..4).none { on(b - it) } || (7..10).none { on(b + it) }) sum += 40
            }
        }
        for (y in 0 until size - 1) for (x in 0 until size - 1) if (dark[y][x] == dark[y][x + 1] && dark[y][x] == dark[y + 1][x] && dark[y][x] == dark[y + 1][x + 1]) sum += 3
        val part = dark.sumOf { row -> row.count { it } } * 100 / (size * size)
        return sum + abs(part - 50) / 5 * 10
    }
}
