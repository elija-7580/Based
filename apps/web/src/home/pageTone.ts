// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Farbe einer Seite auf „Jump back in“ (`desk-*`), aus ihrer Kennung: dieselbe Rechnung wie `nativeTone` am iPhone, damit
// eine Seite auf jedem Gerät gleich aussieht. Reihenfolge und Zahlen deshalb nicht ändern.
const TONES = ["sun", "mint", "sky", "peach", "lilac"] as const;
export const pageTone = (id: string) => TONES[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length]!;
