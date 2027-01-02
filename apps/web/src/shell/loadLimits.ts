// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wann ein nachgeladener Teil als gescheitert gilt. Auch scripts/retry-styles.ts liest das, also ohne weitere Importe.

/** So oft lädt ein gezeichneter Teil von selbst: einmal, und nach einem Fehlschlag sofort noch einmal. */
export const TRIES = 2;
/**
 * So lange wartet ein Versuch. Große Teile (300 kB) brauchen bei 100 kbit/s rund 25 s. Abgebrochen wird dabei nichts: Kommt
 * die Antwort später, gilt sie noch.
 */
export const ATTEMPT_MS = 30_000;
