// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: worüber dieses Gerät Bescheid sagt (alle neue Mail, nur VIP, nichts) und wie viel ungelesen ist. Eigene kleine
// Datei, damit Leiste und Einstellungen nicht den ganzen Mail-Bereich laden; gefüllt wird sie von `notify.ts`.
const KEY = "based.mail.alerts";
export type MailAlertMode = "all" | "vip" | "off";
export const MAIL_ALERT_OPTIONS: readonly { id: MailAlertMode; label: string }[] = [
  { id: "all", label: "All new mail" },
  { id: "vip", label: "Only VIPs" },
  { id: "off", label: "Off" },
];

function cell<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: T) => { if (next === value) return; value = next; for (const fn of listeners) fn(); },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => void listeners.delete(fn); },
  };
}

function stored(): MailAlertMode {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v === "vip" || v === "off" ? v : "all";
  } catch { return "all"; }
}

const mode = cell<MailAlertMode>(stored());
/** Wahl je Gerät. Hinweise erscheinen nur, wenn „Desktop notifications“ an ist (`inbox/alerts.ts`). */
export const mailAlerts = {
  get: mode.get,
  subscribe: mode.subscribe,
  set(next: MailAlertMode) {
    try { globalThis.localStorage?.setItem(KEY, next); } catch { /* nur für diese Sitzung */ }
    mode.set(next);
  },
};

/** Ungelesene Mail in den Posteingängen: die Zahl an „Mail“ in der Leiste. */
export const mailUnread = cell(0);
