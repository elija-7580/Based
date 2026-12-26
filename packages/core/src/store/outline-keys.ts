// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schlüssel der Seitenleisten-Struktur (outline.ts baut sie). Eigene Datei: die Oberfläche braucht nur die Namen, nicht
// den Aufbau aus dem Store.
export const PRIVATE_SECTION = "private";
/** BSD-235: Sektion für geteilte Seiten ohne bekannte Eltern (Gast-Modus). */
export const SHARED_SECTION = "shared";

export const sectionKey = (id: string) => "section:" + id;
