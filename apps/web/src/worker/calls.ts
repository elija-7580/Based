// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Bereich Calls: Anfragen der Oberfläche an den Store (Liste aller Aufnahmen, Suche in Titeln und Transkripten,
// Umbenennen, Löschen). Eine Aufnahme ist ein Meeting-Block (packages/core/src/model/meeting.ts) – kein neues
// Datenformat. Sprachnotizen (Apple Watch, „Record a voice note“) sind Meeting-Blöcke mit dem Titel „Voice note — …“.
import {
  appendTranscript, applyMeetingSummary, createMeeting, createPage, derivedID, ensureWorkspaceTasks, isTrashed, meetingBlocks as allMeetingBlocks, meetingNotesText, meetingSummaryTexts, pageHoldsOnly, plainText, setMeetingTitle,
  titleOf, trashPages, updateMeeting, type Block, type TranscriptSegment, type WorkspaceStore,
} from "@based/core";
import { domain } from "@based/brain";
import { normalizeEmail } from "@based/brain/crm/domains";

export type CallsQuery =
  | { op: "list" }
  /** Open or create notes for one calendar occurrence. Never starts recording. */
  | { op: "eventNotes"; eventID: string; startMs: number; title: string }
  | { op: "contacts"; id: string }
  | { op: "attendees"; id: string; expected: string[]; attendees: string[] }
  | { op: "followUp"; id: string; segmentID: string; quote: string; title: string; contact?: { id: string; email: string } }
  | { op: "followUpSource"; id: string; taskID: string }
  /** Treffer in Titeln, Transkripten, Notizen und Zusammenfassungen (Antwort: CallSearchHit[], in der Reihenfolge der Liste). */
  | { op: "search"; query: string }
  /** Seite, auf der die Aufnahme steht und ihre Art (Antwort: { pageID, kind } oder undefined, wenn es sie nicht mehr gibt). */
  | { op: "get"; id: string }
  /** `from`: nur umbenennen, solange noch dieser Titel dort steht (Titelvorschlag, nie über einen eigenen hinweg). */
  | { op: "rename"; id: string; title: string; from?: string }
  /** Antwort: "page" (Seite im Papierkorb), "block" (nur der Block entfernt) oder undefined. Ein Undo-Schritt. */
  | { op: "delete"; id: string }
  /** Neue Seite mit Meeting-Block (Antwort: { id, pageID }); `voiceNote`: Titel „Voice note — …“. */
  | { op: "create"; voiceNote?: boolean }
  /** Testdaten: `count` Aufnahmen über die letzten Wochen, die ersten mit Transkript und Zusammenfassung. */
  | { op: "seed"; count: number; longTitle?: boolean };

/** Eine Aufnahme in der Liste (auch für den Reiter „Calls“ einer Firma oder Person im Bereich Customers). */
export interface CallListItem {
  /** ID des Meeting-Blocks. */
  id: string;
  pageID: string;
  title: string;
  kind: "meeting" | "voiceNote";
  status: string;
  atMs: number;
  durationS?: number;
  /** Namen der Sprecher und der eingetragenen Teilnehmer (Namen oder E-Mail-Adressen). */
  speakers: string[];
  attendees: string[];
  /** Anfang der Zusammenfassung als Klartext, falls vorhanden. */
  summary?: string;
}

/** Treffer der Suche: ohne `snippet` passt der Titel, sonst die Stelle im Transkript; ohne `seconds` steht sie in Notizen oder Zusammenfassung. */
export interface CallSearchHit {
  id: string;
  snippet?: string;
  speaker?: string;
  seconds?: number;
}

const SWIFT_EPOCH_MS = 978_307_200_000;
const SUMMARY_CHARS = 220;
const SNIPPET_BEFORE = 18;
const SNIPPET_AFTER = 80;
const VOICE_NOTE = /^voice note\b/i;

const meetingBlocks = (store: WorkspaceStore): Block[] => allMeetingBlocks(store).filter((b) => !isTrashed(store, b.id));

/** Sprachnotiz oder Meeting? Ältere Sprachnotizen erkennt nur ihr Titel. */
const kindOf = (store: WorkspaceStore, b: Block, pageID: string): CallListItem["kind"] =>
  b.props?.meeting?.voiceNote || VOICE_NOTE.test(plainText(b.text)) || VOICE_NOTE.test(titleOf(store, pageID)) ? "voiceNote" : "meeting";

export function listCalls(store: WorkspaceStore): CallListItem[] {
  const out: CallListItem[] = [];
  for (const b of meetingBlocks(store)) {
    const pageID = store.containingPage(b.id);
    if (!pageID) continue;
    const info = b.props?.meeting;
    const pageTitle = titleOf(store, pageID);
    const title = plainText(b.text) || pageTitle || "Call";
    const item: CallListItem = {
      id: b.id, pageID, title, kind: kindOf(store, b, pageID),
      status: info?.status ?? "ready", atMs: (info?.startedAt ?? b.createdAt) * 1000 + SWIFT_EPOCH_MS,
      speakers: (info?.speakers ?? []).map((s) => s.name), attendees: [...(info?.attendees ?? [])],
    };
    if (info?.duration !== undefined) item.durationS = info.duration;
    const summary = meetingSummaryTexts(store, b.id).join(" ");
    if (summary) item.summary = summary.length > SUMMARY_CHARS ? summary.slice(0, SUMMARY_CHARS).trimEnd() + "…" : summary;
    out.push(item);
  }
  return out.sort((a, b) => b.atMs - a.atMs);
}

/** Ausschnitt um die Fundstelle, an Wortgrenzen gekürzt; davor wenig, damit der Treffer auch in schmalen Zeilen sichtbar bleibt. */
export function snippetAround(text: string, at: number, length: number, before = SNIPPET_BEFORE, after = SNIPPET_AFTER): string {
  let from = Math.max(0, at - before);
  let to = Math.min(text.length, at + length + after);
  if (from > 0) { const sp = text.indexOf(" ", from); if (sp >= 0 && sp < at) from = sp + 1; }
  if (to < text.length) { const sp = text.lastIndexOf(" ", to); if (sp > at + length) to = sp; }
  return (from > 0 ? "…" : "") + text.slice(from, to).trim() + (to < text.length ? "…" : "");
}

function searchCalls(store: WorkspaceStore, query: string): CallSearchHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const meetings = new Map(meetingBlocks(store).map((b) => [b.id, b] as const));
  const hits = new Map<string, CallSearchHit>();
  // Je Aufnahme die früheste Stelle im Transkript.
  store.scanBlocks(['"transcript"'], (b) => {
    if (b.type !== "transcript" || !b.parent.startsWith("b:")) return;
    const meeting = meetings.get(b.parent.slice(2));
    if (!meeting) return;
    for (const s of (b.props?.segments ?? []) as TranscriptSegment[]) {
      const at = s.t.toLowerCase().indexOf(q);
      if (at < 0) continue;
      const known = hits.get(meeting.id);
      if (known?.seconds !== undefined && known.seconds <= s.s) continue;
      const hit: CallSearchHit = { id: meeting.id, snippet: snippetAround(s.t, at, q.length), seconds: s.s };
      const name = meeting.props?.meeting?.speakers?.find((x) => x.id === s.sp)?.name;
      if (name) hit.speaker = name;
      hits.set(meeting.id, hit);
    }
  }, { ignoreCase: true });
  for (const b of meetings.values()) {
    if (hits.has(b.id)) continue;
    const page = store.containingPage(b.id);
    const title = (plainText(b.text) + "\n" + (page ? titleOf(store, page) : "")).toLowerCase();
    if (title.includes(q)) { hits.set(b.id, { id: b.id }); continue; }
    // Quick Find fand Notizen, die Suche hier nicht (Astra, 26.12.2026, Befund 23).
    for (const text of [...meetingNotesText(store, b.id).split("\n"), ...meetingSummaryTexts(store, b.id)]) {
      const at = text.toLowerCase().indexOf(q);
      if (at < 0) continue;
      hits.set(b.id, { id: b.id, snippet: snippetAround(text, at, q.length) });
      break;
    }
  }
  return [...hits.values()];
}

function deleteCall(store: WorkspaceStore, id: string): "page" | "block" | undefined {
  const b = store.blocks.get(id);
  if (!b || b.type !== "meeting") return undefined;
  const page = store.containingPage(id);
  if (page && pageHoldsOnly(store, page, id)) {
    trashPages(store, [page]);
    return store.isReadOnly ? undefined : "page";
  }
  store.deleteBlocks([id]);
  return store.isReadOnly ? undefined : "block";
}

function renameCall(store: WorkspaceStore, id: string, title: string, from: string | undefined): boolean {
  const b = store.blocks.get(id);
  const name = title.trim();
  if (!b || b.type !== "meeting" || !name || (from !== undefined && plainText(b.text) !== from)) return false;
  setMeetingTitle(store, id, name);
  return !store.isReadOnly;
}

const day = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + ", " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function createCall(store: WorkspaceStore, voiceNote: boolean): { id: string; pageID: string } | undefined {
  const title = (voiceNote ? "Voice note — " : "Meeting notes — ") + day(new Date());
  const pageID = createPage(store, { title });
  const id = createMeeting(store, { parent: "b:" + pageID, title, ...(voiceNote ? { info: { status: "ready", voiceNote: true } } : {}) });
  return store.blocks.has(id) ? { id, pageID } : undefined;
}

/** The occurrence key survives a rename. Do not store calendar IDs, URLs or attendees in the notes. */
function eventNotes(store: WorkspaceStore, q: Extract<CallsQuery, { op: "eventNotes" }>): { id: string; pageID: string } | undefined {
  if (!q.eventID.trim() || !Number.isSafeInteger(q.startMs)) throw new Error("The calendar event is missing a valid identifier or time.");
  const key = [q.eventID, String(q.startMs)];
  const id = derivedID("calendar-meeting", ...key);
  const existing = store.blocks.get(id);
  if (existing) {
    const pageID = existing.type === "meeting" && !isTrashed(store, id) ? store.containingPage(id) : undefined;
    return pageID ? { id, pageID } : undefined;
  }
  const pageID = derivedID("calendar-notes", ...key);
  const page = store.blocks.get(pageID);
  if (page && (page.type !== "page" || isTrashed(store, pageID))) return undefined;
  if (store.isReadOnly) throw new Error("Open a writable workspace to create meeting notes.");
  const title = q.title.trim() || "Meeting notes";
  store.atomic("Create meeting notes", () => {
    if (!page) createPage(store, { id: pageID, title });
    createMeeting(store, { id, parent: "b:" + pageID, title });
  });
  if (store.isReadOnly || !store.blocks.has(id)) throw new Error("Couldn’t save meeting notes. Check your workspace and try again.");
  return { id, pageID };
}

const SEED_TOPICS = [
  "Weekly sync with Northwind", "Pricing review", "Onboarding call with Acme", "Roadmap planning", "Interview debrief",
  "Design critique", "Quarterly numbers", "Support escalation", "Partner intro", "Idea for the capture flow",
];
const SEED_LINES: [string, string][] = [
  ["me", "Thanks for joining. I want to settle the rollout plan and the open pricing question today."],
  ["s1", "Sounds good. On our side the pilot team is ready, we only need the export to work with our warehouse."],
  ["me", "The export ships next week. Can you send two sample files so we can test against real data?"],
  ["s1", "Yes, I will send them by Thursday. For pricing we would prefer annual billing with a pilot discount."],
  ["me", "Annual billing works. I will draft the offer and include the pilot discount for the first twenty seats."],
  ["s1", "Great. Then let us meet again in two weeks to review the pilot results."],
];

function seedCalls(store: WorkspaceStore, count: number, longTitle: boolean): string[] {
  const ids: string[] = [];
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    const sample = now - 20 * 60_000 - i * 7 * 3_600_000;
    const startMs = i === 0 ? Math.max(sample, new Date(now).setHours(0, 0, 0, 0)) : sample;
    const voice = i % 4 === 3;
    const topic = SEED_TOPICS[i % SEED_TOPICS.length]!;
    const title = i === 1 && longTitle
      ? "Kickoff for the migration of every customer workspace to the new storage format including the rollout plan, the fallback plan and the communication plan for all teams"
      : voice ? "Voice note — " + day(new Date(startMs)) : i >= SEED_TOPICS.length ? `${topic} ${Math.floor(i / SEED_TOPICS.length) + 1}` : topic;
    const duration = voice ? 42 + (i % 5) * 31 : 600 + (i % 7) * 545;
    const pageID = createPage(store, { title });
    const id = createMeeting(store, {
      parent: "b:" + pageID, title, undoable: false,
      info: {
        status: i === 2 ? "processing" : "done", startedAt: (startMs - SWIFT_EPOCH_MS) / 1000, endedAt: (startMs - SWIFT_EPOCH_MS) / 1000 + duration, duration,
        speakers: voice ? [{ id: "me", name: "Me", isMe: true }] : [{ id: "me", name: "Me", isMe: true }, { id: "s1", name: "Dana Okafor" }],
        attendees: voice ? [] : ["dana@northwind.example"],
      },
    });
    ids.push(id);
    if (i < 6 && i !== 2) {
      const lines = voice ? SEED_LINES.slice(0, 1) : SEED_LINES;
      appendTranscript(store, id, lines.map(([sp, t], n) => ({ id: `${id}-${n}`, s: n * 14, e: n * 14 + 12, sp, t })));
      if (i < 3) applyMeetingSummary(store, id, "The export ships next week and Northwind sends two sample files by Thursday.\n\n- Annual billing with a pilot discount for the first twenty seats\n- Dana sends sample files by Thursday [0:42]\n- Review the pilot in two weeks");
    }
  }
  return ids;
}

export function callsRequest(store: WorkspaceStore, q: CallsQuery): unknown {
  switch (q.op) {
    case "list": return listCalls(store);
    case "eventNotes": return eventNotes(store, q);
    case "contacts": return domain.callContacts(store, q.id);
    case "attendees": {
      const block = store.blocks.get(q.id);
      if (!block || block.type !== "meeting" || isTrashed(store, q.id)) throw new Error("This meeting no longer exists.");
      if (store.isReadOnly) throw new Error("Open a writable workspace to edit attendees.");
      const current = block.props?.meeting?.attendees ?? [];
      if (current.length !== q.expected.length || current.some((a, i) => a !== q.expected[i])) {
        throw new Error("Attendees changed. Reopen the list to review the latest names.");
      }
      for (const a of q.attendees) {
        if (current.includes(a)) continue; // Keep imported names and original display formatting.
        if (normalizeEmail(a) !== a || q.attendees.some((b) => b !== a && normalizeEmail(b) === a)
          || q.attendees.indexOf(a) !== q.attendees.lastIndexOf(a)) throw new Error("Enter a new attendee email.");
      }
      if (q.attendees.length !== current.length || q.attendees.some((a, i) => a !== current[i])) {
        updateMeeting(store, q.id, (m) => { m.attendees = [...q.attendees]; }, { name: "Edit attendees" });
      }
      if (store.isReadOnly) throw new Error("Couldn’t save attendees. Check your workspace and try again.");
      return true;
    }
    case "followUpSource": return domain.callTaskSource(store, q.id, q.taskID);
    case "followUp": {
      if (store.isReadOnly) throw new Error("Open a writable workspace to create tasks.");
      const result = store.atomic("Create meeting follow-up", () => {
        const tracker = ensureWorkspaceTasks(store);
        if (!tracker) throw new Error("Restore the Tasks database first.");
        const task = domain.callFollowUp(store, {
          meetingID: q.id, databaseID: tracker.databaseID, title: q.title, quote: q.quote, segmentID: q.segmentID,
          ...(q.contact ? { personID: q.contact.id, contactEmail: q.contact.email } : {}),
        });
        return { ...task, title: titleOf(store, task.taskID) };
      });
      if (!result || store.isReadOnly) throw new Error("Couldn’t save the task. Check your workspace and try again.");
      return result;
    }
    case "search": return searchCalls(store, q.query);
    case "get": {
      const b = store.blocks.get(q.id);
      const pageID = b?.type === "meeting" && !isTrashed(store, q.id) ? store.containingPage(q.id) : undefined;
      return b && pageID ? { pageID, kind: kindOf(store, b, pageID) } : undefined;
    }
    case "rename": return renameCall(store, q.id, q.title, q.from);
    case "delete": return deleteCall(store, q.id);
    case "create": return createCall(store, q.voiceNote === true);
    // Eine Transaktion: 2.000 einzelne Commits kosteten in Chromium (OPFS) eine halbe Minute je Test.
    case "seed": return store.atomic("Seed", () => seedCalls(store, q.count, q.longTitle === true), { undoable: false });
  }
}
