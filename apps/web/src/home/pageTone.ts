// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Farbe einer Seite auf „Jump back in“ (`desk-*`), aus ihrer Kennung: auch für die Karten am iPhone (`nativeTone`), damit
// eine Seite auf jedem Gerät gleich aussieht. Reihenfolge und Zahlen deshalb nicht ändern.
export const PAGE_TONES = ["sun", "mint", "sky", "peach", "lilac"] as const;
export type PageTone = (typeof PAGE_TONES)[number];
export const pageTone = (id: string) => PAGE_TONES[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % PAGE_TONES.length]!;
