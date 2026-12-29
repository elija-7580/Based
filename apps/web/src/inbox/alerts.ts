// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Desktop-Hinweise für neue Benachrichtigungen (pro Gerät, Standard aus): nur wenn der Mensch sie eingeschaltet und
// der Browser bzw. die App sie erlaubt hat, und nur während Based nicht im Vordergrund ist – im Vordergrund reicht der
// Punkt an der Leiste. Was beim ersten Stand schon da war, meldet sich nicht.
import type { NotificationData, Rec } from "@based/brain";

const KEY = "based.inbox.desktopAlerts";
const listeners = new Set<() => void>();

const read = (): boolean => {
  try {
    return globalThis.localStorage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
let enabled = read();
// Ein anderer Tab schaltet um: hier gilt es sofort mit, sonst kämen Hinweise trotz „aus“ (Astra, E1-036).
globalThis.window?.addEventListener?.("storage", (e) => {
  if (e.key !== KEY && e.key !== null) return;
  enabled = read();
  for (const fn of listeners) fn();
});

// Die Erlaubnis nachzusehen fragt den Browser-Prozess und hält so lange an (gemessen: bis 8 ms), und die Mail-Liste fragt
// bei jedem Zeichnen. Ändern lässt sie sich nur außerhalb der Seite: gemerkt bis zur Rückkehr ins Fenster.
let denied: boolean | undefined;
globalThis.window?.addEventListener?.("focus", () => { denied = undefined; });

export const desktopAlerts = {
  get: (): boolean => enabled,
  subscribe: (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  },
  /** Gibt es die Schnittstelle hier überhaupt? */
  supported: (): boolean => typeof Notification !== "undefined",
  /** Hat der Mensch sie im Browser abgelehnt? Dann lässt sich der Schalter nicht einschalten. */
  blocked: (): boolean => (denied ??= typeof Notification !== "undefined" && Notification.permission === "denied"),
  /** Einschalten fragt einmal um Erlaubnis; ohne sie bleibt der Schalter aus. */
  async set(on: boolean): Promise<boolean> {
    let next = on;
    if (on) {
      if (typeof Notification === "undefined") next = false;
      else if (Notification.permission !== "granted") next = (await Notification.requestPermission()) === "granted";
    }
    denied = undefined;
    enabled = next;
    try {
      globalThis.localStorage?.setItem(KEY, next ? "1" : "0");
    } catch {
      // nur für diese Sitzung
    }
    for (const fn of listeners) fn();
    return next;
  },
};

/** Was seit dem letzten Stand neu und ungelesen ist. Der erste Stand ist nur die Ausgangslage. */
export function newUnseen(known: Set<string> | undefined, list: readonly Rec<NotificationData>[]): { known: Set<string>; fresh: Rec<NotificationData>[] } {
  const next = new Set(list.map((n) => n.id));
  if (!known) return { known: next, fresh: [] };
  return { known: next, fresh: list.filter((n) => n.data.state === "unseen" && !known.has(n.id)) };
}

/** Text des Hinweises: „Main agent finished“ / „Draft the launch plan“. */
export const alertText = (n: NotificationData): { title: string; body: string } => ({ title: n.title, body: [n.subject, n.body].filter(Boolean).join(" · ") });

/** Im Hintergrund heißt wie in Mail: verdeckt, oder ein anderes Programm hat den Fokus. */
const inBackground = () => { const doc = globalThis.document; return !doc || doc.hidden || !doc.hasFocus(); };

/** Hinweis zeigen, wenn eingeschaltet, erlaubt und Based im Hintergrund ist. Höchstens drei auf einmal. */
export function showDesktopAlerts(fresh: readonly Rec<NotificationData>[], onOpen: () => void) {
  if (!enabled || !fresh.length || typeof Notification === "undefined" || Notification.permission !== "granted" || !inBackground()) return;
  for (const n of fresh.slice(0, 3)) {
    const t = alertText(n.data);
    try {
      const alert = new Notification(t.title, { body: t.body, tag: n.data.key });
      alert.onclick = () => {
        globalThis.focus?.();
        onOpen();
        alert.close();
      };
    } catch {
      // manche Umgebungen erlauben Hinweise nur aus einem Service Worker: dann bleibt es beim Punkt an der Leiste
    }
  }
}
