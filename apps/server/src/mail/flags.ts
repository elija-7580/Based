// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Farbe der Flagge. Sie steht wie bei Apple Mail in drei Kennzeichen am Mailserver (`$MailFlagBit0` bis `2`, eine
// Zahl von 0 bis 6), damit beide Programme dieselbe Farbe zeigen. Ohne Kennzeichen ist eine Flagge rot.
import { MAIL_FLAG_COLORS, type MailFlagColor } from "@based/brain/mail";

const BITS = ["$MailFlagBit0", "$MailFlagBit1", "$MailFlagBit2"] as const;

/** Farbe als Zahl; 0 (rot) auch, wenn gar keine Flagge da ist. */
export function flagColorOf(flags: readonly string[]): number {
  const lower = new Set(flags.map((f) => f.toLowerCase()));
  if (!lower.has("\\flagged")) return 0;
  const n = BITS.reduce((sum, bit, i) => sum + (lower.has(bit.toLowerCase()) ? 1 << i : 0), 0);
  return n < MAIL_FLAG_COLORS.length ? n : 0;
}
export const flagColorName = (n: number): MailFlagColor => MAIL_FLAG_COLORS[n] ?? "red";
export const flagColorIndex = (color: MailFlagColor): number => Math.max(0, MAIL_FLAG_COLORS.indexOf(color));
/** Welche Kennzeichen für diese Farbe zu setzen und zu entfernen sind. */
export function flagColorChange(n: number): { add: string[]; remove: string[] } {
  return { add: BITS.filter((_, i) => n & (1 << i)), remove: BITS.filter((_, i) => !(n & (1 << i))) };
}
