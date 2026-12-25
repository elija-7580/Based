// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Namen, die von außen kommen (Konto, Gerät, Gast, Link): gekürzt nur zwischen ganzen Zeichen.
import { cutText } from "@based/core";

/** Längster Name in UTF-16-Einheiten. */
export const NAME_MAX = 80;

/** Name ohne Rand, höchstens `NAME_MAX` lang. `slice` schnitt mitten in ein Emoji und ließ „\u{FFFD}“ stehen. */
export const shortName = (value: string): string => cutText(value.trim(), NAME_MAX).trimEnd();
