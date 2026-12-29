// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eingang (Elija 11.12.2026: Benachrichtigungen und „For you“ wie bei Macro): der Takt im Hauptthread. Alle fünf
// Minuten – und sofort beim Start, beim Zurückkehren in den Tab und auf Wunsch – gleicht der Store-Worker den Eingang
// mit dem Workspace ab (`inboxSync`). Der Hauptthread gibt mit, was nur er kennt: die Termine von heute aus den
// Kalendern (Based und verbundene) und die Routinen-Vorlagen. Was dabei neu entsteht, geht an die Zuhörer (Desktop-Hinweis).
import type { InboxSyncExtra, NotificationData, Rec } from "@based/brain";
import type { CalendarEvent } from "@based/brain/calendar";
import { calendarStore } from "../calendar/store.js";
import { ROUTINE_PRESETS } from "../team/routines.js";
import type { StoreClient } from "../worker/client.js";

const EVERY_MS = 5 * 60_000;
type Created = (created: readonly Rec<NotificationData>[]) => void;

export class InboxTicker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private running: Promise<boolean> | undefined;
  private listeners = new Set<Created>();

  constructor(private readonly client: StoreClient, private readonly now: () => number = () => Date.now()) {}

  /** Neue Benachrichtigungen aus einem Abgleich dieses Tabs. */
  onCreated(fn: Created): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  private onVisible = () => {
    if (!document.hidden) void this.tick();
  };

  start() {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    globalThis.document?.addEventListener("visibilitychange", this.onVisible);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    globalThis.document?.removeEventListener("visibilitychange", this.onVisible);
  }

  /** Termine von jetzt bis Mitternacht, auch die aus Based selbst; ohne Termine und ohne verbundenen Kalender (oder ohne Netz) keine Liste. */
  private async events(): Promise<CalendarEvent[] | undefined> {
    try {
      const store = calendarStore();
      const now = this.now();
      const d = new Date(now);
      const events = await store.eventsBetween(now - 3_600_000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
      return events.length || store.getState().calendars.length ? events : undefined;
    } catch {
      return undefined;
    }
  }

  /** Jetzt abgleichen (ein Lauf zur Zeit; wer währenddessen ruft, wartet auf denselben). `false`: er ging nicht. */
  tick(): Promise<boolean> {
    return (this.running ??= (async () => {
      try {
        const events = await this.events();
        const extra: InboxSyncExtra = { routineIdeas: ROUTINE_PRESETS.map((p) => ({ id: p.id, name: p.name, when: p.when, prompt: p.prompt, description: p.description })), ...(events ? { events } : {}) };
        const out = await this.client.agents<{ created: Rec<NotificationData>[] }>({ op: "inboxSync", extra });
        if (out.created.length) for (const fn of this.listeners) fn(out.created);
        return true;
      } catch {
        // schreibgeschützt, Worker beschäftigt: der nächste Takt holt es nach
        return false;
      } finally {
        this.running = undefined;
      }
    })());
  }
}

let shared: InboxTicker | undefined;
export const inboxTicker = (client: StoreClient): InboxTicker => (shared ??= new InboxTicker(client));
