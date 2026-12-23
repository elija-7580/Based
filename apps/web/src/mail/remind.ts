// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: „Remind me“ (Maßstab Apple Mail: Erinnern und Nachfassen). Die Zeiten zur Wahl, ihr Text und das Menü dazu.
// Eine eigene Zeit geht über den Kalender und die Uhrzeitliste von Based, ohne Fenster.
import type { MailReminder } from "@based/brain/mail";
import { openCalendar, openTimeList, showMenu, type MenuEntry } from "@based/ui/native";
import { deliveryTime } from "./delivery.js";

export type ReminderChoice = Pick<MailReminder, "at" | "kind">;

const MORNING = 8, EVENING = 18;
const at = (now: Date, days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime();
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, hourCycle: "h23" });

/** „today, 18:00“, „tomorrow, 08:00“, „Mon, Dec 28, 08:00“ (Ortszeit). */
export function whenText(ms: number, now = new Date()): string {
  const d = new Date(ms);
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - at(now, 0, 0)) / 86_400_000);
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday"
    : d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const }) });
  return `${day}, ${clock(d)}`;
}

/** Wann sie wiederkommen kann: nur, was heute noch Sinn ergibt, das Nächste zuerst. */
export function remindTimes(now = new Date()): { label: string; at: number }[] {
  const later = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 3).getTime();
  const evening = at(now, 0, EVENING), weekday = now.getDay();
  return [
    ...(later < evening ? [{ label: "Later today", at: later }] : []),
    ...(now.getTime() < evening - 3600_000 ? [{ label: "This evening", at: evening }] : []),
    { label: "Tomorrow", at: at(now, 1, MORNING) },
    ...(weekday >= 1 && weekday <= 4 ? [{ label: "This weekend", at: at(now, 6 - weekday, MORNING + 1) }] : []),
    ...(weekday === 0 ? [] : [{ label: "Next week", at: at(now, 8 - weekday, MORNING) }]),
  ];
}

export const replyTimes = (now = new Date()): { label: string; at: number }[] => [
  { label: "By tomorrow", at: at(now, 1, MORNING) }, { label: "In 3 days", at: at(now, 3, MORNING) }, { label: "In a week", at: at(now, 7, MORNING) },
];

const two = (n: number) => String(n).padStart(2, "0");

/** Menü am Knopf oder an der Zeile. `current`: gesetzte Erinnerung, die sich dann auch entfernen lässt. */
export function openRemindMenu(anchor: Element, onPick: (choice: ReminderChoice | null) => void, current?: MailReminder, onError: (text: string) => void = () => undefined) {
  const now = new Date();
  const entry = (kind: MailReminder["kind"]) => (t: { label: string; at: number }): MenuEntry =>
    ({ label: t.label, hint: whenText(t.at, now).replace(/^./, (c) => c.toUpperCase()), checked: current?.kind === kind && current.at === t.at, run: () => onPick({ at: t.at, kind }) });
  const own = () => {
    const d = new Date(at(now, 1, MORNING));
    openCalendar(anchor, {
      value: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`,
      onPick: (day) => openTimeList(anchor, { value: "08:00", onPick: (time) => {
        const ms = deliveryTime({ mode: "later", day, time });
        if (ms === undefined || ms <= Date.now()) onError("Choose a time in the future.");
        else onPick({ at: ms, kind: "later" });
      } }),
    });
  };
  const entries: MenuEntry[] = [
    { heading: "Bring it back" }, ...remindTimes(now).map(entry("later")), { label: "Pick a time…", run: own },
    { heading: "Only if no one replies" }, ...replyTimes(now).map(entry("no-reply")),
    ...(current ? [{ separator: true } as const, { label: "Remove reminder", run: () => onPick(null) }] : []),
  ];
  return showMenu(entries, anchor, { label: "Remind me" });
}
