// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

/**
 * Was unter „The answer failed“ steht. Ohne Verbindung sagt der Browser je nach Hersteller etwas anderes und nie etwas
 * Hilfreiches („Failed to fetch“, „Load failed“); alles andere (HTTP-Fehler des Anbieters) bleibt wörtlich. Im Verlauf
 * steht weiter der Rohtext, danach entscheidet die Wiederaufnahme der Agenten.
 */
export function failureText(error: string): string {
  return /^(TypeError: )?(failed to fetch|load failed|fetch failed|networkerror when attempting to fetch resource|network error)\.?$/i.test(error.trim())
    ? "Couldn’t reach the model. Check your connection and your Based server, then try again."
    : error;
}
