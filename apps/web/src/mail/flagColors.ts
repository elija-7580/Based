// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Flaggen in Farben wie in Apple Mail (⇧L oder „More“ → „Flag color…“). Die Farbe steht beim Mailserver, Apple
// Mail zeigt dieselbe.
import { MAIL_FLAG_COLORS, type MailFlagColor } from "@based/brain/mail";
import { showMenu, type MenuEntry } from "@based/ui/native";

export const FLAG_TONE: Record<MailFlagColor, string> = {
  red: "var(--block-red-text)", orange: "var(--block-orange-text)", yellow: "var(--block-yellow-text)", green: "var(--block-green-text)",
  blue: "var(--block-blue-text)", purple: "var(--block-purple-text)", gray: "var(--muted)",
};
export const flagLabel = (c: MailFlagColor) => c.charAt(0).toUpperCase() + c.slice(1);

/** Menü der sieben Farben am Knopf oder an der Zeile. `null`: die Flagge entfernen. */
export function openFlagMenu(anchor: Element, current: MailFlagColor | undefined, flagged: boolean, onPick: (color: MailFlagColor | null) => void) {
  const entries: MenuEntry[] = [
    ...MAIL_FLAG_COLORS.map((c): MenuEntry => ({ label: flagLabel(c), icon: "flag", tone: FLAG_TONE[c], checked: current === c, run: () => onPick(c) })),
    ...(flagged ? [{ separator: true } as const, { label: "Remove flag", hint: "L", run: () => onPick(null) }] : []),
  ];
  return showMenu(entries, anchor, { label: "Flag color" });
}
