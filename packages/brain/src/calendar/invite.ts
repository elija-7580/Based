// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Termineinladungen in Mails (iTIP, RFC 5546): die Einladung lesen und dem Einladenden antworten. Ohne Netz; was damit
// geschieht, entscheidet der Mail-Dienst.
import { eventRecurrence, parseLine, unfold, wallEvents, type EventRecurrence, type Prop } from "./ics.js";

export type InviteAnswer = "accepted" | "tentative" | "declined";
export interface InvitePerson { address: string; name?: string | undefined; answer?: InviteAnswer | undefined }

export interface Invitation {
  /** `request`: Einladung oder Änderung; `cancel`: abgesagt; `reply`: jemand antwortet auf eine eigene; `publish`: Termin zur Kenntnis. */
  method: "request" | "cancel" | "reply" | "publish";
  uid: string;
  /** Ein einzelnes Datum einer Reihe (RECURRENCE-ID). */
  occurrence?: string | undefined;
  /** Zählt mit jeder Änderung des Termins hoch. */
  sequence: number;
  title: string;
  startMs: number;
  endMs: number;
  allDay: boolean;
  /** `startMs` und `endMs` sind Wandzeiten, als UTC gerechnet: ganztägig, oder die Mail nennt keine Zeitzone. */
  wall?: boolean | undefined;
  zone?: string | undefined;
  location?: string | undefined;
  notes?: string | undefined;
  url?: string | undefined;
  repeats?: boolean | undefined;
  /** Nur, wenn Based die Regel genauso abbilden kann. */
  recurrence?: EventRecurrence | undefined;
  organizer?: InvitePerson | undefined;
  people: InvitePerson[];
  /** Zeilen des Originals, die eine Antwort wiederholen muss. */
  echo: string[];
}

const MAX_CHARS = 256 * 1024;
const MAX_ECHO = 16 * 1024;
const MAX_PEOPLE = 40;
const ANSWERS: Record<string, InviteAnswer> = { ACCEPTED: "accepted", TENTATIVE: "tentative", DECLINED: "declined" };
const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+$/;

function person(p: Prop): InvitePerson | undefined {
  const address = p.value.trim().replace(/^mailto:/i, "");
  if (address.length > 254 || !ADDRESS.test(address)) return undefined;
  const name = (p.params.CN ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().slice(0, 200);
  const answer = ANSWERS[(p.params.PARTSTAT ?? "").toUpperCase()];
  return { address, ...(name && name.toLowerCase() !== address.toLowerCase() ? { name } : {}), ...(answer ? { answer } : {}) };
}

/** Die Einladung einer Mail (Inhalt von `text/calendar`). Mehrere Termine: der Termin selbst geht vor seinen Ausnahmen. */
export function readInvitation(text: string): Invitation | undefined {
  if (text.length > MAX_CHARS || !/^\s*BEGIN:VCALENDAR/i.test(text)) return undefined;
  const zones: string[] = [], events: string[][] = [];
  let method = "", block: string[] | undefined, inZone = false;
  for (const line of unfold(text)) {
    if (/^BEGIN:VTIMEZONE$/i.test(line)) inZone = true;
    if (inZone) { zones.push(line); if (/^END:VTIMEZONE$/i.test(line)) inZone = false; continue; }
    if (/^BEGIN:VEVENT$/i.test(line)) block = [];
    block?.push(line);
    if (/^END:VEVENT$/i.test(line) && block) { events.push(block); block = undefined; }
    if (!block && /^METHOD:/i.test(line)) method = line.slice(7).trim().toLowerCase();
  }
  if (method !== "request" && method !== "cancel" && method !== "reply" && method !== "publish") return undefined;
  const chosen = events.find((e) => !e.some((l) => /^RECURRENCE-ID[;:]/i.test(l))) ?? events[0];
  if (!chosen) return undefined;
  // Der Stand „abgesagt“ steht schon in `method`; der Leser unten ließe solche Termine weg.
  const lines = chosen.filter((l) => !/^STATUS:/i.test(l));
  const [event] = wallEvents(lines);
  if (!event || !event.uid || event.uid.length > 1000) return undefined;

  const props: Prop[] = [];
  let depth = 0;
  for (const line of lines.slice(1, -1)) {
    if (/^BEGIN:/i.test(line)) depth++;
    else if (/^END:/i.test(line)) depth--;
    else if (depth === 0) { const p = parseLine(line); if (p) props.push(p); }
  }
  const organizer = props.filter((p) => p.name === "ORGANIZER").map(person).find((p) => p);
  const people = props.filter((p) => p.name === "ATTENDEE" && !/^(ROOM|RESOURCE)$/i.test(p.params.CUTYPE ?? "")).slice(0, MAX_PEOPLE).flatMap((p) => person(p) ?? []);
  const occurrence = props.find((p) => p.name === "RECURRENCE-ID")?.value.trim();
  const sequence = Number(props.find((p) => p.name === "SEQUENCE")?.value ?? 0);
  const repeats = props.some((p) => p.name === "RRULE" || p.name === "RDATE");
  const recurrence = repeats ? eventRecurrence(lines) : undefined;
  const kept = lines.filter((l) => /^(UID|SEQUENCE|RECURRENCE-ID|DTSTART|DTEND|DURATION|SUMMARY|ORGANIZER)[;:]/i.test(l));
  const echo = [...zones, "BEGIN:VEVENT", ...kept];
  if (echo.reduce((n, l) => n + l.length, 0) > MAX_ECHO) return undefined;
  return {
    method, uid: event.uid, ...(occurrence ? { occurrence } : {}), sequence: Number.isSafeInteger(sequence) && sequence > 0 ? sequence : 0,
    title: event.title.slice(0, 1000), startMs: event.startMs, endMs: event.endMs, allDay: event.allDay, ...(event.wall ? { wall: true } : {}),
    ...(event.zone ? { zone: event.zone } : {}), ...(event.location ? { location: event.location.slice(0, 2000) } : {}),
    ...(event.notes ? { notes: event.notes.slice(0, 16_000) } : {}), ...(event.url ? { url: event.url } : {}),
    ...(repeats ? { repeats } : {}), ...(recurrence ? { recurrence } : {}), ...(organizer ? { organizer } : {}), people, echo,
  };
}

/** Höchstens 75 Bytes je Zeile (RFC 5545, 3.1). */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "", bytes = 0;
  for (const c of line) {
    const n = new TextEncoder().encode(c).length;
    if (bytes + n > 74) { out.push(cur); cur = " "; bytes = 1; }
    cur += c;
    bytes += n;
  }
  return [...out, cur].join("\r\n");
}

/** Die Antwort an den Einladenden als iCalendar (`METHOD:REPLY`). */
export function invitationReply(invite: Pick<Invitation, "echo">, me: { address: string; name?: string | undefined }, answer: InviteAnswer, nowMs: number): string {
  const name = (me.name ?? "").replace(/["\p{Cc}]/gu, "").trim();
  const stamp = new Date(nowMs).toISOString().replace(/[-:]|\.\d{3}/g, "");
  return ["BEGIN:VCALENDAR", "PRODID:-//Based//Based Mail//EN", "VERSION:2.0", "METHOD:REPLY", ...invite.echo,
    `ATTENDEE;PARTSTAT=${answer.toUpperCase()}${name ? `;CN="${name}"` : ""}:mailto:${me.address}`, `DTSTAMP:${stamp}`, "END:VEVENT", "END:VCALENDAR", ""].map(fold).join("\r\n");
}
