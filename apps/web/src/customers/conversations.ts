// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsschicht (Plan „Based benutzbar machen“, Etappe 5, Entscheidung 4 vom 12.12.2026): Was mit einer Person
// gesprochen wurde, kommt aus Adaptern – je Quelle einer. Nichts wird kopiert: jeder Adapter fragt seine Quelle nach
// den Adressen der Person und liefert Einträge mit Kanal, Zeit und Ziel (`based://…`). Reihenfolge der Quellen laut
// Entscheidung: zuerst die sauberen, live angebundenen (Mail, Kalender, Calls im Workspace), danach Exporte
// (WhatsApp, LinkedIn, Meta, Telegram) über eigene Adapter, nie über inoffizielle Clients.
import { objectLink } from "@based/core";
import type { CalendarEvent } from "@based/brain/calendar";
import type { MailThreadSummary } from "@based/brain/mail";
import { caldavStore } from "../calendar/caldavStore.js";
import { eventKey } from "../calendar/planner.js";
import { calendarStore } from "../calendar/store.js";

export type Channel = "mail" | "calendar" | (string & {});

export interface Conversation {
  atMs: number;
  channel: Channel;
  title: string;
  detail?: string | undefined;
  /** Adresse des Dings (`based://mail/<thread>`); ohne: nur Anzeige. */
  link?: string | undefined;
  /** Mail: ungelesen; nur in „Gesendet“ gefunden, also von dir. */
  unread?: boolean;
  sent?: boolean;
  /** Liegt in der Zukunft (Termin). */
  upcoming?: boolean;
  /** Kennung des Termins: ein Klick öffnet genau ihn. */
  eventID?: string;
}

/** Wer: alle Adressen und Namen einer Person (bei einer Firma: ihrer Personen). */
export interface Who {
  emails: string[];
  names: string[];
}

export interface ConversationAdapter {
  channel: Channel;
  /** Kanal in Worten („Mail“, „Calendar“). */
  label: string;
  /** `gap` ruft auf, wer nur einen Teil lesen konnte: das Gefundene zählt, die Lücke wird genannt. */
  load: (who: Who, gap?: () => void) => Promise<Conversation[]>;
}

const adapters = new Map<Channel, ConversationAdapter>();

/** Einen Adapter anmelden (je Kanal einer). Liefert die Abmeldung. */
export function registerConversationAdapter(a: ConversationAdapter): () => void {
  adapters.set(a.channel, a);
  return () => { if (adapters.get(a.channel) === a) adapters.delete(a.channel); };
}

export const conversationChannels = (): ConversationAdapter[] => [...adapters.values()];

/** Alle Gespräche mit einer Person, neueste zuerst; ein Adapter, der scheitert (offline, kein Konto), fehlt einfach. */
export async function conversationsWith(who: Who): Promise<{ items: Conversation[]; failed: string[]; /** Quellen, die nur zum Teil geantwortet haben. */ partial: string[] }> {
  if (!who.emails.length && !who.names.length) return { items: [], failed: [], partial: [] };
  const failed: string[] = [], partial = new Set<string>();
  const all = await Promise.all([...adapters.values()].map((a) => a.load(who, () => partial.add(a.label)).catch(() => { failed.push(a.label); return [] as Conversation[]; })));
  return { items: all.flat().sort((x, y) => y.atMs - x.atMs), failed, partial: [...partial] };
}

const lower = (who: Who) => new Set(who.emails.map((e) => e.trim().toLowerCase()).filter(Boolean));

const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const PIECE_MS = 91 * DAY_MS;

/** Termine, bei denen die Person eingeladen ist oder einlädt (Kalender des Servers bzw. dieses Geräts). */
export const calendarAdapter: ConversationAdapter = {
  channel: "calendar",
  label: "Calendar",
  load: async (who, gap) => {
    const addresses = lower(who);
    if (!addresses.size) return [];
    const store = calendarStore();
    await store.refresh().catch(() => undefined);
    const now = Date.now();
    // Die Agenda (`events`) reicht nur ein paar Tage zurück: für den Verlauf das letzte Jahr eigens holen, den Server in
    // Stücken, wie der Kalender es tut.
    const dav = caldavStore();
    await dav.load().catch(() => undefined);
    const pieces: Promise<CalendarEvent[]>[] = [store.eventsBetween(now - YEAR_MS, now)];
    if (dav.getState().accounts.length) for (let from = now - YEAR_MS; from < now; from += PIECE_MS) pieces.push(dav.eventsBetween(from, Math.min(now, from + PIECE_MS), true));
    const past = await Promise.allSettled(pieces);
    const events = new Map<string, CalendarEvent>();
    for (const e of [...past.flatMap((p) => (p.status === "fulfilled" ? p.value : [])), ...store.getState().events]) events.set(eventKey(e), e);
    if (past.some((p) => p.status === "rejected")) {
      if (past.every((p) => p.status === "rejected") && !events.size) throw new Error("The calendar could not be read.");
      gap?.();
    }
    return [...events.values()]
      .filter((e) => e.people?.some((p) => addresses.has(p.email.toLowerCase())))
      .map((e) => ({ atMs: e.startMs, channel: "calendar", eventID: e.id, title: e.title || "Event", ...(e.location ? { detail: e.location } : {}), ...(e.startMs > now ? { upcoming: true } : {}) }));
  },
};

/** Mail-Unterhaltungen mit einer Adresse der Person (Suche auf dem Server, je Adresse höchstens 20). */
export const mailAdapter: ConversationAdapter = {
  channel: "mail",
  label: "Mail",
  load: async (who, gap) => {
    const addresses = lower(who);
    if (!addresses.size) return [];
    const { mailStore } = await import("../mail/store.js");
    const api = await Promise.race([mailStore().mailApi(), new Promise<"late">((r) => setTimeout(() => r("late"), 2000))]);
    if (api === "late") throw new Error("The mail server did not answer.");
    if (!api) return [];
    const seen = new Set<string>();
    const out: Conversation[] = [];
    // Eingang, Gesendet und Archiv: auch Gespräche, die nur von dir ausgingen oder schon abgelegt sind
    const all = [...addresses], pages: { address: string; folder: "inbox" | "sent" | "archive"; threads: MailThreadSummary[] }[] = [];
    let asked = 0;
    // Fünf Adressen auf einmal, damit eine große Firma den Server nicht mit Anfragen überhäuft.
    for (let i = 0; i < all.length; i += 5) {
      const part = await Promise.allSettled(all.slice(i, i + 5).flatMap((address) => (["inbox", "sent", "archive"] as const).map(async (folder) => ({ address, folder, threads: (await api.threads({ q: address, folder, limit: 20 })).threads }))));
      asked += part.length;
      pages.push(...part.flatMap((p) => (p.status === "fulfilled" ? [p.value] : [])));
      if (!pages.length) break;
    }
    if (asked && !pages.length) throw new Error("Mail could not be reached.");
    if (pages.length < asked) gap?.();
    for (const { address, folder, threads } of pages) {
      for (const t of threads) {
        // Absender stehen in `participants`; in „Gesendet“ ist das man selbst, dort reicht der Treffer der Suche
        if (seen.has(t.id) || (folder !== "sent" && !t.participants.some((p) => p.address.toLowerCase() === address))) continue;
        seen.add(t.id);
        out.push({ atMs: t.date, channel: "mail", title: t.subject || "(no subject)", detail: t.snippet, link: objectLink({ type: "mail", id: t.id }), ...(t.unread ? { unread: true } : {}), ...(folder === "sent" ? { sent: true } : {}) });
      }
    }
    return out;
  },
};

registerConversationAdapter(mailAdapter);
registerConversationAdapter(calendarAdapter);
