// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
package com.friedrichulrich.based.ui

/** The logos that `LogoPaths` can't hold: the G in its four colours, and the cloud, drawn as a line like the signs of Based. The same
 *  as in apps/mobile/ios/App/Screens/LogoPaths.swift, from apps/web/src/connections/logoMarks.ts (GOOGLE_G, CLOUD, with their origin). */
internal object LogoParts {
    /** Without a colour it is that of the text. `line`: how wide it is drawn, or a surface. */
    class Part(val path: String, val color: Long?, val line: Float? = null)
    val all: Map<String, List<Part>> = mapOf(
        "google" to listOf(
            Part("M 12 4.75 C 13.77 4.75 15.355 5.36 16.605 6.55 L 20.03 3.125 C 17.95 1.19 15.235 0 12 0 C 7.31 0 3.255 2.69 1.28 6.61 L 5.27 9.705 C 6.215 6.86 8.87 4.75 12 4.75 Z", 0xEA4335),
            Part("M 23.49 12.275 C 23.49 11.49 23.415 10.73 23.3 10 L 12 10 L 12 14.51 L 18.47 14.51 C 18.18 15.99 17.34 17.25 16.08 18.1 L 19.945 21.1 C 22.2 19.01 23.49 15.92 23.49 12.275 Z", 0x4285F4),
            Part("M 5.265 14.295 C 5.025 13.57 4.885 12.8 4.885 12 C 4.885 11.2 5.02 10.43 5.265 9.705 L 1.275 6.61 C 0.46 8.23 0 10.06 0 12 C 0 13.94 0.46 15.77 1.28 17.39 L 5.265 14.295 Z", 0xFBBC05),
            Part("M 12 24 C 15.24 24 17.965 22.935 19.945 21.095 L 16.08 18.095 C 15.005 18.82 13.62 19.245 12 19.245 C 8.87 19.245 6.215 17.135 5.265 14.29 L 1.275 17.385 C 3.255 21.31 7.31 24 12 24 Z", 0x34A853),
        ),
        "cloud" to listOf(Part("M 7 18.5 C 4.63 18.5 2.67 16.66 2.51 14.3 C 2.35 11.94 4.05 9.86 6.4 9.54 C 7.43 7.02 10.03 5.52 12.73 5.87 C 15.42 6.22 17.55 8.34 17.9 11.04 C 19.87 11.32 21.27 13.1 21.1 15.08 C 20.93 17.06 19.24 18.56 17.25 18.5 Z", null, 2f)),
    )
}
