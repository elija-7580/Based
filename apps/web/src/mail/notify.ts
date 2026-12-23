// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Bescheid sagen, während Based im Hintergrund ist – neue Mail und fällige Erinnerungen als Hinweis des Systems,
// ungelesene Mail als Zahl an „Mail“ und am App-Symbol. Im Vordergrund reicht die Zahl in der Leiste.
import { displayName, type MailEvent, type MailReminderEvent } from "@based/brain/mail";
import { desktopAlerts } from "../inbox/alerts.js";
import { isTauri } from "../desktop.js";
import { mailAlerts, mailUnread, type MailAlertMode } from "./alerts.js";
import type { MailStore } from "./store.js";

type Event = MailEvent | MailReminderEvent;
export interface MailNotice { title: string; body: string; tag: string; threadId?: string }

/** Mehr Hinweise auf einmal werden zu einem zusammengefasst. */
const MAX_NOTICES = 3;
/** So lange sammeln, bis angezeigt wird: ein Abgleich bringt oft mehrere Mails kurz nacheinander. */
const GATHER_MS = 400;

/** Was zu zeigen ist. Stumme Unterhaltungen melden sich nie; eine Erinnerung hat man selbst gesetzt, sie gilt auch bei „Only VIPs“. */
export function mailNotices(events: readonly Event[], mode: MailAlertMode): MailNotice[] {
  if (mode === "off") return [];
  const notices = events.flatMap((e): MailNotice[] => {
    const body = e.subject.trim() || "(no subject)";
    if (e.type === "mail.reminder") return [{ title: e.kind === "no-reply" ? "No reply yet" : `Reminder: ${displayName(e.from)}`, body, tag: `mail-reminder:${e.threadId}`, threadId: e.threadId }];
    if (!e.unread || e.muted || (mode === "vip" && !e.vip)) return [];
    return [{ title: displayName(e.from), body: [body, e.snippet.trim()].filter(Boolean).join("\n"), tag: `mail:${e.messageId}`, threadId: e.threadId }];
  });
  if (notices.length <= MAX_NOTICES) return notices;
  const names = [...new Set(events.filter((e) => notices.some((n) => n.threadId === e.threadId)).map((e) => displayName(e.from)))];
  return [{ title: `${notices.length} new messages`, body: names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : ""), tag: "mail:several" }];
}

/** Zahl am App-Symbol: Dock der Mac-App, sonst die installierte Web-App. */
async function appBadge(count: number) {
  try {
    if (isTauri()) await (await import("@tauri-apps/api/window")).getCurrentWindow().setBadgeCount(count || undefined);
    else if (count) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
  } catch { /* nicht überall erlaubt: dann bleibt es bei der Zahl in der Leiste */ }
}

const inBackground = () => document.hidden || !document.hasFocus();

export function watchMail(store: MailStore, onOpen: (threadId?: string) => void): () => void {
  store.background = () => desktopAlerts.get() && mailAlerts.get() !== "off";
  let waiting: Event[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    const events = waiting;
    waiting = [];
    timer = undefined;
    if (!desktopAlerts.get() || typeof Notification === "undefined" || Notification.permission !== "granted" || !inBackground()) return;
    for (const n of mailNotices(events, mailAlerts.get())) {
      try {
        const notice = new Notification(n.title, { body: n.body, tag: n.tag });
        notice.onclick = () => { globalThis.focus?.(); onOpen(n.threadId); notice.close(); };
      } catch { /* manche Umgebungen erlauben Hinweise nur aus einem Service Worker */ }
    }
  };
  const offEvents = store.onEvent((e) => { waiting.push(e); timer ??= setTimeout(show, GATHER_MS); });
  const offAccounts = store.watchReviews();
  let badge: number | undefined;
  const count = () => {
    const unread = store.getState().accounts.reduce((n, a) => n + a.unread, 0);
    mailUnread.set(unread);
    const next = mailAlerts.get() === "off" ? 0 : unread;
    if (next !== badge && (next || badge !== undefined)) { badge = next; void appBadge(next); }
  };
  count();
  const offs = [offEvents, offAccounts, store.subscribe(count), mailAlerts.subscribe(count)];
  return () => {
    clearTimeout(timer);
    for (const off of offs) off();
    store.background = () => false;
    mailUnread.set(0);
  };
}
