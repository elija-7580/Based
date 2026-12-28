// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Mail: Termineinladungen an der Stelle der Nachricht (Maßstab Apple Mail). Oben steht, was wann ist und ob man da Zeit
// hat; „Accept“ und „Maybe“ antworten dem Einladenden und tragen den Termin in den Based-Kalender ein, „Decline“ nimmt ihn
// wieder heraus. Steht derselbe Termin schon in einem verbundenen Kalender, kommt kein zweiter dazu.
import { deviceZone, fromWall, LOCAL_CALENDAR, type CalendarEvent } from "@based/brain/calendar";
import type { MailInvite, MailInviteAnswer, MailMessage } from "@based/brain/mail";
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useState, useSyncExternalStore } from "react";
import { calendarStore } from "../calendar/store.js";
import { routeToHash } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import type { MailStore } from "./store.js";

/** Ein Termin ohne Dauer bekommt im Kalender eine Viertelstunde, sonst ließe er sich dort nicht anfassen. */
const SHORTEST = 15 * 60_000;

/** Von wann bis wann der Termin im Kalender steht; dieselbe Spanne prüft, was sich überschneidet. */
const spanOf = ({ startMs, endMs }: { startMs: number; endMs: number }) => ({ startMs, endMs: endMs > startMs ? endMs : startMs + SHORTEST });

/** Die Zeiten der Einladung auf der Uhr dieses Geräts. */
export function inviteRange(i: Pick<MailInvite, "startMs" | "endMs" | "wall">): { startMs: number; endMs: number } {
  const at = (ms: number) => (i.wall ? fromWall(ms, deviceZone()) : ms);
  return { startMs: at(i.startMs), endMs: at(i.endMs) };
}

/** „Tue, Jan 12, 2027, 09:00 – 10:00“; ganztägig ohne Uhrzeit, der letzte Tag zählt mit. */
export function inviteWhen(i: Pick<MailInvite, "startMs" | "endMs" | "wall" | "allDay">): string {
  const { startMs, endMs } = inviteRange(i), a = new Date(startMs), b = new Date(i.allDay ? endMs - 1 : endMs);
  const day = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const time = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const same = day(a) === day(b);
  if (i.allDay) return same ? `${day(a)}, all day` : `${day(a)} – ${day(b)}`;
  if (endMs <= startMs) return `${day(a)}, ${time(a)}`;
  return same ? `${day(a)}, ${time(a)} – ${time(b)}` : `${day(a)}, ${time(a)} – ${day(b)}, ${time(b)}`;
}

const REPEATS = { daily: ["day", "days"], weekly: ["week", "weeks"], monthly: ["month", "months"], yearly: ["year", "years"] } as const;
function repeatText(i: MailInvite): string | undefined {
  if (!i.repeats) return undefined;
  const r = i.recurrence;
  if (!r) return "Repeats";
  const [one, several] = REPEATS[r.frequency];
  return `Repeats every ${r.interval ? `${r.interval} ${several}` : one}${r.until ? ` until ${new Date(r.until + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : ""}`;
}

/**
 * Was zur Zeit der Einladung schon im Kalender steht. `twin`: derselbe Termin, in einem verbundenen Kalender. `alike`: heißt
 * gleich und beginnt gleich, hat aber ein anderes Ende oder einen anderen Ort; ob es derselbe ist, entscheidet die Person.
 */
export function around(i: MailInvite, events: readonly CalendarEvent[]): { twin?: CalendarEvent; alike?: CalendarEvent; clash?: CalendarEvent } {
  const { startMs, endMs } = spanOf(inviteRange(i)), text = (v: string | undefined) => (v ?? "").trim().toLowerCase(), title = text(i.title);
  const named = (e: CalendarEvent) => e.startMs === startMs && text(e.title) === title;
  const same = (e: CalendarEvent) => named(e) && (e.endMs === endMs || e.endMs === inviteRange(i).endMs) && (!text(e.location) || !text(i.location) || text(e.location) === text(i.location));
  const own = (e: CalendarEvent) => i.eventId !== undefined && (e.seriesID ?? e.id) === i.eventId;
  const twin = events.find((e) => same(e) && !own(e)), alike = twin ? undefined : events.find((e) => named(e) && !own(e));
  const clash = i.allDay ? undefined : events.find((e) => !e.allDay && !e.free && e.startMs < endMs && e.endMs > startMs && !same(e) && !own(e));
  return { ...(twin ? { twin } : {}), ...(alike ? { alike } : {}), ...(clash ? { clash } : {}) };
}

/** Ein Teil ging: der Text sagt selbst, welcher. */
class PartDone extends Error {}

const SAID: Record<MailInviteAnswer, string> = { accepted: "You accepted.", tentative: "You answered maybe.", declined: "You declined." };
const THEY: Record<MailInviteAnswer, string> = { accepted: "accepted", tentative: "might come to", declined: "declined" };

interface InviteButton { id: string; label: string; variant?: "primary" | "ghost"; run: () => void; busy?: boolean }
export interface InviteView {
  method: MailInvite["method"]; answer?: MailInviteAnswer | undefined; /** Einladung mit Kopf und Knöpfen, sonst nur ein Satz (Antwort eines Gasts). */ title?: string;
  /** Wann, dann was dazu gehört. */ when?: string; facts?: string; state?: string; /** Was zur selben Zeit schon im Kalender steht. */ clash?: string | undefined; buttons: InviteButton[]; busy: boolean; /** Wartet auf eine Antwort. */ ask: boolean; quiet: boolean;
}

/** Was an der Einladung steht und was man damit tun kann. Der Browser und die iPhone-App (mobile/NativeMail.tsx) zeichnen dasselbe. */
export function useInvite(m: MailMessage, store: MailStore, client: StoreClient | undefined): InviteView | undefined {
  const invite = m.invite;
  const [busy, setBusy] = useState<MailInviteAnswer | "calendar">();
  const [again, setAgain] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>();
  const open = !!invite && !!client && (invite.method === "request" || invite.method === "publish") && !invite.later;
  const range = invite && inviteRange(invite), from = range?.startMs, to = range?.endMs;
  const linked = invite?.eventId;
  // Läuft an dieser Einladung schon etwas? Die Sperre gilt der Nachricht, auch wenn sie dazwischen zugeklappt war.
  const working = useSyncExternalStore(store.subscribe, () => store.inviteBusy(m.id));
  /** Angelegt oder gelöscht, nur die Verbindung mit der Mail fehlt noch. */
  const unlinked = useSyncExternalStore(store.subscribe, () => store.inviteLinks.get(m.id));
  // Was die App gerade einträgt oder herausnimmt, meldet der Kalender erst einen Moment später.
  const calendars = calendarStore(), planned = useSyncExternalStore(calendars.subscribe, calendars.getState).events;
  useEffect(() => {
    if (!open || from === undefined || to === undefined || to < Date.now()) return;
    let live = true;
    void calendars.eventsBetween(from, spanOf({ startMs: from, endMs: to }).endMs)
      .then((list) => { if (live) setEvents([...list, ...planned]); }, () => undefined);
    return () => { live = false; };
  }, [open, from, to, calendars, planned]);
  if (!invite || !range) return undefined;

  const host = invite.organizer?.name || invite.organizer?.address;
  if (invite.method === "reply") {
    const who = invite.people.find((p) => p.answer);
    return who ? { method: "reply", state: `${who.name || who.address} ${THEY[who.answer!]} “${invite.title}”, ${inviteWhen(invite)}.`, buttons: [], busy: false, ask: false, quiet: true } : undefined;
  }

  const { twin, alike, clash } = around(invite, events ?? []), span = spanOf(range);
  const connect = async (eventId: string | null) => {
    store.inviteLinks.set(m.id, eventId);
    try { await store.linkInvite(m.id, eventId); } catch (e) {
      throw new PartDone(`The event was ${eventId ? "added to" : "removed from"} your calendar, but this invitation could not be updated. ${e instanceof Error ? e.message : ""}`.trim());
    }
    store.inviteLinks.delete(m.id);
  };
  /** Den Termin im Based-Kalender anlegen, oder den früher angelegten auf den neuen Stand bringen. */
  const save = async (asked = false) => {
    if (!client) return;
    // Beim letzten Mal schon angelegt: nur noch verbinden, nie ein zweites Mal anlegen (Astra E7-014).
    const made = store.inviteLinks.get(m.id);
    if (made && await client.agents<CalendarEvent | null>({ op: "calendarEvent", id: made })) { await connect(made); return; }
    const fields = {
      title: invite.title, startMs: range.startMs, endMs: span.endMs, allDay: invite.allDay, zone: !invite.allDay && invite.zone ? invite.zone : deviceZone(),
      location: invite.location ?? "", notes: invite.notes ?? "", url: invite.url ?? "", recurrence: invite.recurrence ?? null,
    };
    const old = linked ? await client.agents<CalendarEvent | null>({ op: "calendarEvent", id: linked }) : null;
    if (old?.ref) await client.agents({ op: "calendarChange", change: { kind: "update", ref: old.ref, fields, ...(old.seriesID ? { scope: "series" as const } : {}) } });
    else {
      // Erst fragen, was jetzt dort steht: „noch nicht geladen“ ist nicht „nichts da“ (Astra E7-013).
      const now = around(invite, [...await calendars.eventsBetween(range.startMs, span.endMs), ...calendars.getState().events]);
      if (now.twin || (now.alike && !asked)) return;
      // Unter dieser Kennung kennt der Kalender den Termin (`workspaceEventByID`); das Anlegen nennt nur die des Records.
      await connect("workspace:" + await client.agents<string>({ op: "calendarChange", change: { kind: "create", fields } }));
    }
  };
  const drop = async () => {
    if (!client || !linked) return;
    const old = await client.agents<CalendarEvent | null>({ op: "calendarEvent", id: linked });
    if (old?.ref) await client.agents({ op: "calendarChange", change: { kind: "delete", ref: old.ref, ...(old.seriesID ? { scope: "series" as const } : {}) } });
    await connect(null);
  };
  const run = async (what: MailInviteAnswer | "calendar", job: () => Promise<void>, failed: string) => {
    if (store.inviteBusy(m.id)) return;
    setBusy(what);
    await store.withInvite(m.id, async () => {
      try { await job(); } catch (e) { store.notify(e instanceof PartDone ? e.message : `${failed} ${e instanceof Error ? e.message : String(e)}`.trim(), "error"); }
    });
    setBusy(undefined);
  };
  const answer = (a: MailInviteAnswer) => run(a, async () => {
    if (!(await store.answerInvite(m.id, a))) return;
    setAgain(false);
    try {
      if (a === "declined") await drop();
      // Ein verschobenes Datum einer Reihe trägt Based nicht von selbst ein: die Reihe steht vielleicht schon im Kalender.
      else if (!twin && !invite.occurrence) await save();
    } catch (e) { if (e instanceof PartDone) throw new PartDone("Your answer was sent. " + e.message); throw new Error(`Your answer was sent, but the calendar did not change. ${e instanceof Error ? e.message : ""}`.trim()); }
  }, "");

  const past = range.endMs < Date.now() && !invite.repeats;
  const others = invite.people.filter((p) => p.address.toLowerCase() !== invite.organizer?.address.toLowerCase());
  const facts = [
    repeatText(invite), invite.location,
    host ? `${invite.method === "publish" ? "From" : "Invited by"} ${host}${others.length > 1 ? ` with ${others.length} people` : ""}` : undefined,
  ].filter(Boolean).join(" · ");
  const state = invite.method === "cancel" ? `${host ?? "The organizer"} cancelled this event.`
    : invite.later === "cancelled" ? "This event was cancelled later." : invite.later ? "A newer message changes this event."
    : [invite.answer && !again ? SAID[invite.answer] : undefined,
      linked || unlinked ? "It is in your Based calendar." : twin ? `It is already in ${twin.calendarID === LOCAL_CALENDAR.id ? "your Based calendar" : twin.calendar ? `“${twin.calendar}”` : "your calendar"}.` : undefined,
      linked && invite.repeats && !invite.recurrence ? "Only the first date was added." : undefined,
      invite.answer !== "declined" && !past && events && !clash && !alike ? linked || unlinked || twin ? undefined : "Nothing else is planned then." : undefined,
      past ? "This event is over." : undefined].filter(Boolean).join(" ");
  const overlap = (alike || clash) && invite.method !== "cancel" && !invite.later && invite.answer !== "declined" && !past
    ? [alike ? `Another “${alike.title}” starts at the same time.` : undefined, clash && clash !== alike ? `Overlaps with “${clash.title}”.` : undefined].filter(Boolean).join(" ") : undefined;
  const ask = invite.canAnswer && !past && (!invite.answer || again);
  const button = (id: string, label: string, run: () => void, variant?: InviteButton["variant"], waits = false): InviteButton => ({ id, label, run, ...(variant ? { variant } : {}), ...(waits ? { busy: true } : {}) });
  const buttons = [
    ...(ask ? [button("accepted", "Accept", () => void answer("accepted"), "primary", busy === "accepted"), button("tentative", "Maybe", () => void answer("tentative"), undefined, busy === "tentative"),
      button("declined", "Decline", () => void answer("declined"), undefined, busy === "declined"), ...(again ? [button("cancel", "Cancel", () => setAgain(false), "ghost")] : [])]
      : invite.canAnswer && !past ? [button("again", "Change answer", () => setAgain(true), "ghost")] : []),
    ...(client && unlinked !== undefined && !ask ? [button("link", "Try again", () => void run("calendar", unlinked === null ? drop : save, "The invitation could not be updated."), undefined, busy === "calendar")]
      : client && linked && (invite.method === "cancel" || invite.later === "cancelled") ? [button("remove", "Remove from calendar", () => void run("calendar", drop, "The event could not be removed."), undefined, busy === "calendar")]
      : client && linked ? [button("show", "Show in calendar", () => { location.hash = routeToHash({ name: "calendar", event: linked }); }, "ghost")]
      : open && !past && !twin && (!invite.canAnswer || invite.occurrence || (invite.answer && invite.answer !== "declined" && !again))
        ? [button("add", "Add to calendar", () => void run("calendar", () => save(true), "The event could not be added."), "ghost", busy === "calendar")] : []),
  ];
  return { method: invite.method, answer: invite.answer, title: invite.title, when: inviteWhen(invite), facts, state, clash: overlap, buttons, busy: !!busy || working, ask: !!ask, quiet: !ask && !!invite.canAnswer };
}

export function InviteNote({ m, store, client }: { m: MailMessage; store: MailStore; client?: StoreClient | undefined }) {
  const v = useInvite(m, store, client);
  if (!v) return null;
  if (v.title === undefined) return <p className="t-desc mail-note" data-testid="mail-invite" data-method={v.method}><span className="mail-note-text">{v.state}</span></p>;
  return (
    <section className="mail-invite" aria-label="Invitation" data-testid="mail-invite" data-method={v.method} data-answer={v.answer}>
      <p className="t-label mail-invite-title">{v.title}</p>
      <p className="mail-invite-when">{v.when}</p>
      {v.facts ? <p className="t-desc mail-invite-line">{v.facts}</p> : null}
      {v.state || v.clash ? <p className="t-desc mail-invite-line" role="status" data-testid="mail-invite-state">{[v.state, v.clash].filter(Boolean).join(" ")}</p> : null}
      <div className="mail-invite-actions" data-quiet={v.quiet ? "" : undefined}>
        {v.buttons.map((b) => <BasedButton key={b.id} label={b.label} {...(b.variant ? { variant: b.variant } : {})} busy={!!b.busy} disabled={v.busy} onClick={b.run} />)}
      </div>
    </section>
  );
}
