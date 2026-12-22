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

/** Was zur Zeit der Einladung schon im Kalender steht. `twin`: derselbe Termin, in einem verbundenen Kalender. */
export function around(i: MailInvite, events: readonly CalendarEvent[]): { twin?: CalendarEvent; clash?: CalendarEvent } {
  const { startMs, endMs } = inviteRange(i), title = i.title.trim().toLowerCase();
  const same = (e: CalendarEvent) => e.startMs === startMs && e.title.trim().toLowerCase() === title;
  const own = (e: CalendarEvent) => i.eventId !== undefined && (e.seriesID ?? e.id) === i.eventId;
  const twin = events.find((e) => same(e) && !own(e));
  const clash = i.allDay ? undefined : events.find((e) => !e.allDay && !e.free && e.startMs < endMs && e.endMs > startMs && !same(e) && !own(e));
  return { ...(twin ? { twin } : {}), ...(clash ? { clash } : {}) };
}

const SAID: Record<MailInviteAnswer, string> = { accepted: "You accepted.", tentative: "You answered maybe.", declined: "You declined." };
const THEY: Record<MailInviteAnswer, string> = { accepted: "accepted", tentative: "might come to", declined: "declined" };

export function InviteNote({ m, store, client }: { m: MailMessage; store: MailStore; client?: StoreClient | undefined }) {
  const invite = m.invite;
  const [busy, setBusy] = useState<MailInviteAnswer | "calendar">();
  const [again, setAgain] = useState(false);
  const [events, setEvents] = useState<CalendarEvent[]>();
  const open = !!invite && !!client && (invite.method === "request" || invite.method === "publish") && !invite.later;
  const range = invite && inviteRange(invite), from = range?.startMs, to = range?.endMs;
  const linked = invite?.eventId;
  // Was die App gerade einträgt oder herausnimmt, meldet der Kalender erst einen Moment später.
  const calendars = calendarStore(), planned = useSyncExternalStore(calendars.subscribe, calendars.getState).events;
  useEffect(() => {
    if (!open || from === undefined || to === undefined || to < Date.now()) return;
    let live = true;
    void calendars.eventsBetween(from, Math.max(to, from + SHORTEST))
      .then((list) => { if (live) setEvents([...list, ...planned]); }, () => undefined);
    return () => { live = false; };
  }, [open, from, to, calendars, planned]);
  if (!invite || !range) return null;

  const host = invite.organizer?.name || invite.organizer?.address;
  if (invite.method === "reply") {
    const who = invite.people.find((p) => p.answer);
    return who ? (
      <p className="t-desc mail-note" data-testid="mail-invite" data-method="reply">
        <span className="mail-note-text">{who.name || who.address} {THEY[who.answer!]} “{invite.title}”, {inviteWhen(invite)}.</span>
      </p>
    ) : null;
  }

  const { twin, clash } = around(invite, events ?? []);
  /** Den Termin im Based-Kalender anlegen, oder den früher angelegten auf den neuen Stand bringen. */
  const save = async () => {
    if (!client) return;
    const fields = {
      title: invite.title, startMs: range.startMs, endMs: Math.max(range.endMs, range.startMs + SHORTEST), allDay: invite.allDay, zone: !invite.allDay && invite.zone ? invite.zone : deviceZone(),
      location: invite.location ?? "", notes: invite.notes ?? "", url: invite.url ?? "", recurrence: invite.recurrence ?? null,
    };
    const old = linked ? await client.agents<CalendarEvent | null>({ op: "calendarEvent", id: linked }) : null;
    if (old?.ref) await client.agents({ op: "calendarChange", change: { kind: "update", ref: old.ref, fields, ...(old.seriesID ? { scope: "series" as const } : {}) } });
    // Unter dieser Kennung kennt der Kalender den Termin (`workspaceEventByID`); das Anlegen nennt nur die des Records.
    else await store.linkInvite(m.id, "workspace:" + await client.agents<string>({ op: "calendarChange", change: { kind: "create", fields } }));
  };
  const drop = async () => {
    if (!client || !linked) return;
    const old = await client.agents<CalendarEvent | null>({ op: "calendarEvent", id: linked });
    if (old?.ref) await client.agents({ op: "calendarChange", change: { kind: "delete", ref: old.ref, ...(old.seriesID ? { scope: "series" as const } : {}) } });
    await store.linkInvite(m.id, null);
  };
  const run = async (what: MailInviteAnswer | "calendar", job: () => Promise<void>, failed: string) => {
    if (busy) return;
    setBusy(what);
    try { await job(); } catch (e) { store.notify(`${failed} ${e instanceof Error ? e.message : String(e)}`, "error"); } finally { setBusy(undefined); }
  };
  const answer = (a: MailInviteAnswer) => run(a, async () => {
    if (!(await store.answerInvite(m.id, a))) return;
    setAgain(false);
    try {
      if (a === "declined") await drop();
      // Ein verschobenes Datum einer Reihe trägt Based nicht von selbst ein: die Reihe steht vielleicht schon im Kalender.
      else if (!twin && !invite.occurrence) await save();
    } catch (e) { throw new Error(`Your answer was sent, but the calendar did not change. ${e instanceof Error ? e.message : ""}`.trim()); }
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
      linked ? "It is in your Based calendar." : twin ? `It is already in ${twin.calendarID === LOCAL_CALENDAR.id ? "your Based calendar" : twin.calendar ? `“${twin.calendar}”` : "your calendar"}.` : undefined,
      linked && invite.repeats && !invite.recurrence ? "Only the first date was added." : undefined,
      invite.answer !== "declined" && !past && events ? clash ? `Overlaps with “${clash.title}”.` : linked || twin ? undefined : "Nothing else is planned then." : undefined,
      past ? "This event is over." : undefined].filter(Boolean).join(" ");
  const ask = invite.canAnswer && !past && (!invite.answer || again);
  return (
    <section className="mail-invite" aria-label="Invitation" data-testid="mail-invite" data-method={invite.method} data-answer={invite.answer}>
      <p className="t-label mail-invite-title">{invite.title}</p>
      <p className="mail-invite-when">{inviteWhen(invite)}</p>
      {facts ? <p className="t-desc mail-invite-line">{facts}</p> : null}
      {state ? <p className="t-desc mail-invite-line" role="status" data-testid="mail-invite-state">{state}</p> : null}
      <div className="mail-invite-actions" data-quiet={!ask && invite.canAnswer ? "" : undefined}>
        {ask ? (
          <>
            <BasedButton label="Accept" variant="primary" busy={busy === "accepted"} disabled={!!busy} onClick={() => void answer("accepted")} />
            <BasedButton label="Maybe" busy={busy === "tentative"} disabled={!!busy} onClick={() => void answer("tentative")} />
            <BasedButton label="Decline" busy={busy === "declined"} disabled={!!busy} onClick={() => void answer("declined")} />
            {again ? <BasedButton label="Cancel" variant="ghost" disabled={!!busy} onClick={() => setAgain(false)} /> : null}
          </>
        ) : invite.canAnswer && !past ? <BasedButton label="Change answer" variant="ghost" onClick={() => setAgain(true)} /> : null}
        {client && linked && (invite.method === "cancel" || invite.later === "cancelled")
          ? <BasedButton label="Remove from calendar" busy={busy === "calendar"} onClick={() => void run("calendar", drop, "The event could not be removed.")} />
          : client && linked ? <BasedButton label="Show in calendar" variant="ghost" onClick={() => { location.hash = routeToHash({ name: "calendar", event: linked }); }} />
          : open && !past && !twin && (!invite.canAnswer || invite.occurrence || (invite.answer && invite.answer !== "declined" && !again))
            ? <BasedButton label="Add to calendar" variant="ghost" busy={busy === "calendar"} onClick={() => void run("calendar", save, "The event could not be added.")} /> : null}
      </div>
    </section>
  );
}
