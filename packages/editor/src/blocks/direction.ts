// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Schreibrichtung einer Zeile (Arabisch, Hebräisch …). Sie steht an der ganzen Zeile und nicht als `dir="auto"` am
// Feld: So wandern auch Punkt, Nummer, Haken und Pfeil auf die Seite, auf der der Text beginnt.
import { plainText, type Block } from "@based/core";

const LETTER = /\p{L}/u;
const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Mandaic}\p{Script=Samaritan}\p{Script=Hanifi_Rohingya}]/u;

export type Direction = "ltr" | "rtl";

/** Der erste Buchstabe entscheidet, wie bei `dir="auto"`; Zahlen, Satzzeichen und Emoji davor zählen nicht. */
export function textDirection(text: string): Direction {
  const first = LETTER.exec(text)?.[0];
  return first !== undefined && RTL.test(first) ? "rtl" : "ltr";
}

/** Code liest sich immer von links. */
export const blockDirection = (b: Block): Direction => (b.type === "code" ? "ltr" : textDirection(plainText(b.text)));
