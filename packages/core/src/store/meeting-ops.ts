// BSD-226: Meeting-Operationen (Swift BasedCore/Store/MeetingOps.swift). Alles, was Records anfasst, liegt hier –
// Aufnahme und Erkennung laufen in der App. Je Operation eine Transaktion; was die Erkennung schreibt, ist nicht
// rückgängig zu machen (das Undo des Nutzers soll die Ausgabe der Erkennung nicht fressen).
import { keyBetween, keysBetween } from "../sortkeys.js";
import { plainText } from "../richtext.js";
import type { Block, BlockProps, RichText } from "../model/records.js";
import {
  ME_SPEAKER, OTHERS_SPEAKER, segmentOrder, TRANSCRIPT_CHUNK_SIZE, timecode, vocabularyFromContext,
  type MeetingContextItem, type MeetingInfo, type MeetingSectionKind, type MeetingSpeaker, type MeetingStatus, type MeetingTrack,
  type SpeakerTurn, type TranscriptSegment, type AudioTrackRole, assignSpeakers,
} from "../model/meeting.js";
import { MarkdownImporter, type MarkdownBlock } from "../interop/markdown.js";
import { MarkdownExporter } from "../interop/markdown-export.js";
import { toRichText } from "../interop/runs.js";
import { keyOf, type Tx, type WorkspaceStore } from "./store.js";
import { derivedID } from "../interop/importids.js";
import { isTrashed } from "../query/engine.js";
import { createPage, type InsertPosition } from "./pages.js";
import { pageHoldsOnly, retitle } from "./meeting-title.js";

const newID = () => globalThis.crypto.randomUUID().toUpperCase();

const visibleChildren = (store: WorkspaceStore, id: string): Block[] =>
  store.children("b:" + id).map((c) => store.blocks.get(c)).filter((b): b is Block => b !== undefined && b.trashedAt === undefined);

function freshBlock(store: WorkspaceStore, type: string, parent: string, sk: string, now: number, props?: BlockProps, text?: RichText): Block {
  const b: Block = { id: newID(), type, parent, sk, createdAt: now, updatedAt: now };
  if (text !== undefined && text !== "") b.text = text;
  if (props && Object.keys(props).length > 0) b.props = props;
  if (store.userID) b.createdBy = store.userID;
  return b;
}

/** Uhrzeit in Titeln, wie überall in Based: „15:05“, nicht „3:05 PM“ (Befund 63, 26.12.2026). Alte Titel bleiben, wie sie sind. */
const clockOf = (date: Date) => date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function meetingTitleFor(date: Date): string {
  const d = date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const t = clockOf(date);
  return `Meeting notes — ${d}, ${t}`;
}

/** Titel einer Sprachnotiz von der Apple Watch (apps/watch): wie `meetingTitleFor`, mit der Zeit der Aufnahme. */
export function voiceNoteTitleFor(date: Date): string {
  const d = date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const t = clockOf(date);
  return `Voice note — ${d}, ${t}`;
}

/** Vorläufiger Titel einer Sprachnotiz aus der App, bis der Text da ist: ohne Jahr, damit er am Handy in eine Zeile passt. */
export function captureVoiceTitleFor(date: Date): string {
  const d = date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const t = clockOf(date);
  return `Voice note — ${d}, ${t}`;
}

/**
 * Titel, den Based einer Sprachnotiz selbst gibt: „Voice note — …“, früher der Dateiname („Voice note 12-58-57.webm“),
 * und der feste Dateiname, unter dem die iPhone-Hülle eine Aufnahme der Apple Watch übergibt („Watch recording.m4a“).
 */
export const isGeneratedVoiceTitle = (title: string) => /^(?:voice note(?:$| — | · |\s\d{1,2}[-:]\d{2})|watch recording\.m4a$)/i.test(title.trim());

/**
 * Fester Ort für Sprachnotizen (Abnahme Runde 2, 22.12.2026): eine Seite „Voice notes“ statt je einer Seite oben in
 * der Seitenleiste. Die Kennung ist abgeleitet, damit zwei Geräte ohne Absprache dieselbe Seite anlegen.
 */
export const VOICE_NOTES_PAGE_ID = derivedID("voice-notes-home-v1");
export const VOICE_NOTES_TITLE = "Voice notes";

/**
 * Elternseite für eine neue Sprachnotiz; legt „Voice notes“ beim ersten Mal an (innerhalb von `store.atomic` im selben Schritt).
 * `undefined`, wenn die Seite gelöscht wurde: dann landet die Notiz wie früher oben in der Seitenleiste. Wer den
 * festen Ort nicht will, löscht also die Seite. Umbenennen und Verschieben bleiben, die Kennung zählt.
 */
export function voiceNotesHome(store: WorkspaceStore): string | undefined {
  const id = VOICE_NOTES_PAGE_ID;
  const page = store.blocks.get(id);
  if (page) return page.type === "page" && !isTrashed(store, id) ? id : undefined;
  if (store.persistence?.tombstone(`block:${id}`)) return undefined;
  createPage(store, { id, title: VOICE_NOTES_TITLE });
  return store.blocks.has(id) ? id : undefined;
}

/** Wo eine neue Sprachnotiz hingehört: oben in „Voice notes“ (neueste zuerst) oder, ohne die Seite, oben in der Seitenleiste. */
export function voiceNotePlace(store: WorkspaceStore): { parent?: string; position?: InsertPosition } {
  const parent = voiceNotesHome(store);
  if (!parent) return {};
  const first = store.children("b:" + parent)[0];
  return { parent, ...(first ? { position: { kind: "before" as const, id: first } } : {}) };
}

/** Längster Seitentitel aus einer diktierten Notiz; der Rest steht als Absatz auf der Seite. */
export const CAPTURE_TITLE_CHARS = 60;

/**
 * Diktierte Notiz von der Uhr → Seitentitel und Text. Kurze, einzeilige Notizen sind nur der Titel; längere bekommen
 * als Titel den Anfang bis zur Wortgrenze (mit „…“) und stehen ganz im Text, damit nichts verloren geht.
 */
export function captureTextParts(text: string): { title: string; body: string | undefined } {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  if (!clean) return { title: "Untitled", body: undefined };
  const first = clean.split("\n")[0]!.trim();
  if (clean === first && first.length <= CAPTURE_TITLE_CHARS) return { title: first, body: undefined };
  if (first.length <= CAPTURE_TITLE_CHARS) return { title: first, body: clean };
  const cut = first.slice(0, CAPTURE_TITLE_CHARS);
  const space = cut.lastIndexOf(" ");
  return { title: (space > 20 ? cut.slice(0, space) : cut).trimEnd() + "…", body: clean };
}

export interface CreateMeetingOptions {
  /** Elternverweis (`b:<id>` oder `w`). */
  parent: string;
  /** Sortierschlüssel; ohne: ans Ende. */
  sk?: string;
  title?: string;
  id?: string;
  info?: MeetingInfo;
  /** Ein Undo-Schritt im Store (der Editor macht Undo selbst über Yjs). */
  undoable?: boolean;
}

/** Legt einen Meeting-Block mit Notiz- und Zusammenfassungs-Abschnitt an; gibt seine ID zurück. */
export function createMeeting(store: WorkspaceStore, opts: CreateMeetingOptions): string {
  const id = opts.id ?? newID();
  store.transact("New meeting notes", (tx) => {
    putMeeting(store, tx, id, opts.parent, opts.sk ?? store.endKey(opts.parent), opts.title, opts.info);
  }, { undoable: opts.undoable ?? true });
  return id;
}

/** Meeting-Records (Block, Notizen, Zusammenfassung) in eine laufende Transaktion; gibt die ID des Notiz-Abschnitts zurück. */
function putMeeting(store: WorkspaceStore, tx: Tx, id: string, parent: string, sk: string, title?: string, info?: MeetingInfo): string {
  const now = store.now();
  const m = freshBlock(store, "meeting", parent, sk, now, { meeting: info ?? { status: "ready" } }, title ?? meetingTitleFor(new Date(Date.now())));
  m.id = id;
  tx.put({ kind: "block", data: m });
  const keys = keysBetween(2, undefined, undefined);
  let notes = "";
  (["notes", "summary"] as const).forEach((kind, i) => {
    const s = freshBlock(store, "meetingSection", "b:" + id, keys[i]!, now, { meetingSection: kind });
    if (kind === "notes") notes = s.id;
    tx.put({ kind: "block", data: s });
  });
  return notes;
}

/**
 * BSD-407 Teil 5: „/meet“ im Block-Editor – Meeting hinter Block `after` (oder an Stelle des leeren Blocks `after`),
 * dazu eine leere erste Notiz, in die die Schreibmarke kommt. Ein Undo-Schritt, gleiche Records wie `createMeeting`.
 */
export function insertMeetingAfter(store: WorkspaceStore, after: string, opts: { replace?: boolean; title?: string } = {}): { meetingID: string; noteID: string } | undefined {
  const a = store.blocks.get(after);
  if (!a || a.trashedAt !== undefined) return undefined;
  // Ersetzt wird nur ein wirklich leerer Block; sonst kommt das Meeting dahinter.
  const replace = opts.replace === true && plainText(a.text) === "" && store.children("b:" + after).length === 0 && !store.isTrashable(a);
  const meetingID = newID();
  let noteID = "";
  store.transact("New meeting notes", (tx) => {
    const sibs = store.children(a.parent);
    const next = sibs[sibs.indexOf(after) + 1];
    const sk = replace ? a.sk : keyBetween(a.sk, next ? store.blocks.get(next)?.sk : undefined);
    if (replace) tx.remove(keyOf("block", after));
    const notes = putMeeting(store, tx, meetingID, a.parent, sk, opts.title);
    const note = freshBlock(store, "text", "b:" + notes, keyBetween(undefined, undefined), store.now());
    noteID = note.id;
    tx.put({ kind: "block", data: note });
  });
  return { meetingID, noteID };
}

export function meetingInfo(store: WorkspaceStore, id: string): MeetingInfo | undefined {
  const b = store.blocks.get(id);
  return b?.type === "meeting" ? b.props?.meeting ?? { status: "ready" } : undefined;
}

/**
 * BSD-407 Teil 3: Hat die Seite (direkt, ohne Unterseiten) einen Meeting-Block? (Bis Teil 5 öffnete die Hülle solche
 * Seiten im alten Editor; seit Teil 5 kann der Block-Editor Meetings, die Prüfung bleibt für Werkzeuge und Tests.)
 */
export function pageHasMeeting(store: WorkspaceStore, pageID: string): boolean {
  const stack = [...store.children("b:" + pageID)];
  for (let n = 0; stack.length && n < 100_000; n++) {
    const b = store.blocks.get(stack.pop()!);
    if (!b || b.trashedAt !== undefined || b.type === "page" || b.type === "databasePage") continue;
    if (b.type === "meeting") return true;
    stack.push(...store.children("b:" + b.id));
  }
  return false;
}

/** Das Meeting, zu dem ein Block gehört (es selbst, ein Abschnitt, eine Notiz darin oder ein Transkript-Chunk). */
export function meetingContaining(store: WorkspaceStore, id: string): string | undefined {
  let cur: string | undefined = id;
  for (let n = 0; cur && n < 10_000; n++) {
    const b = store.blocks.get(cur);
    if (!b) return undefined;
    if (b.type === "meeting") return b.id;
    if (!b.parent.startsWith("b:")) return undefined;
    cur = b.parent.slice(2);
  }
  return undefined;
}

/** Abschnitt (Notizen/Zusammenfassung), falls vorhanden. */
export function findMeetingSection(store: WorkspaceStore, meeting: string, kind: MeetingSectionKind): string | undefined {
  return visibleChildren(store, meeting).find((b) => b.type === "meetingSection" && b.props?.meetingSection === kind)?.id;
}

/** Abschnitt, bei Bedarf angelegt (Meetings ohne ihn, z. B. aus älteren Versionen). */
export function meetingSection(store: WorkspaceStore, meeting: string, kind: MeetingSectionKind): string {
  const found = findMeetingSection(store, meeting, kind);
  if (found) return found;
  let id = "";
  store.transact("Add section", (tx) => {
    const kids = store.children("b:" + meeting);
    const first = kids[0] ? store.blocks.get(kids[0])?.sk : undefined;
    const last = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined;
    const sk = kind === "notes" ? keyBetween(undefined, first) : keyBetween(last, undefined);
    const b = freshBlock(store, "meetingSection", "b:" + meeting, sk, store.now(), { meetingSection: kind });
    id = b.id;
    tx.put({ kind: "block", data: b });
  }, { undoable: false });
  return id;
}

export function transcriptChunks(store: WorkspaceStore, meeting: string): Block[] {
  return visibleChildren(store, meeting).filter((b) => b.type === "transcript");
}

/**
 * Haben App und Server dieselbe Aufnahme gleichzeitig umgewandelt, steht ihr Text zweimal da. Entfernt die zweite
 * Fassung, aber nur, wenn sie Wort für Wort und an denselben Stellen dasselbe sagt; Bearbeitetes bleibt stehen.
 */
export function dropRepeatedTranscript(store: WorkspaceStore, meeting: string): boolean {
  const same = (a: readonly TranscriptSegment[], b: readonly TranscriptSegment[]) =>
    a.length === b.length && a.every((s, i) => s.t.trim() === b[i]!.t.trim() && s.sp === b[i]!.sp && !s.p && !b[i]!.p && Math.abs(s.s - b[i]!.s) < 0.5);
  const kept: TranscriptSegment[][] = [], extra: string[] = [];
  for (const c of transcriptChunks(store, meeting)) {
    const segments = c.props?.segments ?? [];
    if (segments.length && kept.some((k) => same(k, segments))) extra.push(c.id); else kept.push(segments);
  }
  if (!extra.length || store.isReadOnly) return false;
  store.transact("Transcript", (tx) => { for (const id of extra) tx.remove(keyOf("block", id)); }, { undoable: false });
  return true;
}

/** Das ganze Transkript, nach Zeit. */
export function meetingTranscript(store: WorkspaceStore, meeting: string, includePartial = true): TranscriptSegment[] {
  return transcriptChunks(store, meeting).flatMap((c) => c.props?.segments ?? [])
    .filter((s) => includePartial || s.p !== true)
    .sort(segmentOrder);
}

// MARK: Meeting-Info

export function updateMeeting(store: WorkspaceStore, id: string, f: (m: MeetingInfo) => void, opts: { name?: string; undoable?: boolean } = {}) {
  if (store.blocks.get(id)?.type !== "meeting") return;
  store.transact(opts.name ?? "Edit meeting", (tx) => {
    tx.update(id, (b) => {
      const info = structuredClone(b.props?.meeting ?? { status: "ready" as const });
      f(info);
      b.props = { ...(b.props ?? {}), meeting: info };
    });
  }, { undoable: opts.undoable ?? true });
}

export function setMeetingStatus(store: WorkspaceStore, id: string, status: MeetingStatus) {
  const now = store.now();
  updateMeeting(store, id, (m) => {
    if (status === "recording" && m.startedAt === undefined) m.startedAt = now;
    if ((status === "processing" || status === "done") && m.endedAt === undefined) m.endedAt = now;
    if (status !== "failed") delete m.error;
    m.status = status;
  }, { name: "Meeting status", undoable: false });
}

export function addMeetingTrack(store: WorkspaceStore, id: string, track: MeetingTrack) {
  updateMeeting(store, id, (m) => {
    m.tracks = [...(m.tracks ?? []), track];
    m.duration = Math.max(m.duration ?? 0, track.offset + (track.duration ?? 0));
  }, { name: "Add recording", undoable: false });
}

/** Die Seite heißt mit, solange sie nur diese Aufnahme trägt und noch so heißt wie sie (Gegenstück: `renameOnlyMeeting`). */
export function setMeetingTitle(store: WorkspaceStore, id: string, title: string) {
  const b = store.blocks.get(id);
  if (b?.type !== "meeting") return;
  const page = store.containingPage(id);
  const both = page !== undefined && plainText(store.blocks.get(page)?.text) === plainText(b.text) && pageHoldsOnly(store, page, id);
  store.transact("Rename meeting", (tx) => {
    retitle(tx, id, title);
    if (both) tx.update(page, (x) => { if (title === "") delete x.text; else x.text = title; });
  }, { coalesce: "meeting-title-" + id });
}

/** Titel, den Based einem Meeting beim Anlegen gibt (`meetingTitleFor`), oder keiner. */
const isGeneratedMeetingTitle = (title: string) => /^(?:meeting notes(?: — .*)?)?$/i.test(title.trim());

/**
 * Dateiname einer importierten Aufnahme als Titel: ohne Pfad und Endung, Unterstriche (und ohne Leerzeichen auch
 * Bindestriche zwischen Wörtern) werden Leerzeichen; Datumsangaben bleiben. Sagt der Name nichts („audio.m4a“, eine
 * Kennung), gibt es keinen Titel.
 */
export function titleFromFileName(name: string): string | undefined {
  let t = (name.split(/[\\/]/).pop() ?? "").replace(/\.[a-z0-9]{1,5}$/i, "").trim();
  if (/^[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i.test(t)) return undefined;
  t = t.replace(/_+/g, " ");
  if (!/\s/.test(t.trim()) || name.includes("_")) t = t.replace(/(?<=\p{L})-+(?=[\p{L}\d])|(?<=\d)-+(?=\p{L})/gu, " ");
  t = t.replace(/\s+/g, " ").trim();
  if (!/[\p{L}\d]/u.test(t) || /^(?:audio|recording|new recording|untitled|unknown|file|sound|track)$/i.test(t)) return undefined;
  // „client call“ → „Client call“; Eigennamen wie „iPhone“ bleiben.
  return /^\p{Ll}+(?:\s|$)/u.test(t) ? t[0]!.toUpperCase() + t.slice(1) : t;
}

/** Eine importierte Aufnahme heißt nach ihrer Datei, solange sie noch den Titel vom Anlegen trägt. Eigene Titel bleiben. */
export function nameImportedMeeting(store: WorkspaceStore, id: string, file: string) {
  const b = store.blocks.get(id);
  const title = titleFromFileName(file);
  if (b?.type !== "meeting" || !title || !isGeneratedMeetingTitle(plainText(b.text))) return;
  setMeetingTitle(store, id, title);
}

// MARK: Transkript

/**
 * Segmente einer Live-Erkennung hinzufügen oder ersetzen: gleiche ID ersetzt (vorläufig → endgültig), neue kommen in
 * den letzten Chunk, alle 40 Segmente beginnt ein neuer. Leerer Text entfernt das Segment mit dieser ID. Es wird nur
 * der betroffene (kleine) Chunk neu geschrieben.
 */
export function appendTranscript(store: WorkspaceStore, meeting: string, incoming: readonly TranscriptSegment[]) {
  if (incoming.length === 0 || store.blocks.get(meeting)?.type !== "meeting") return;
  store.transact("Transcribe", (tx) => {
    const now = store.now();
    const chunks = transcriptChunks(store, meeting).map((c) => structuredClone(c));
    const fresh = new Set<number>();
    const location = new Map<string, number>();
    for (let ci = chunks.length - 1; ci >= 0; ci--) {
      for (const s of chunks[ci]!.props?.segments ?? []) if (!location.has(s.id)) location.set(s.id, ci);
    }
    const dirty = new Set<number>();
    const segsOf = (ci: number) => (chunks[ci]!.props ??= {}).segments ??= [];
    for (const seg of incoming) {
      const remove = seg.t.trim() === "";
      const at = location.get(seg.id);
      if (at !== undefined) {
        const segs = segsOf(at);
        const i = segs.findIndex((s) => s.id === seg.id);
        if (remove) {
          if (i >= 0) segs.splice(i, 1);
          location.delete(seg.id);
        } else if (i >= 0) segs[i] = seg;
        else segs.push(seg);
        dirty.add(at);
        continue;
      }
      if (remove) continue;
      const lastChunk = chunks[chunks.length - 1];
      if (!lastChunk || (lastChunk.props?.segments?.length ?? 0) >= TRANSCRIPT_CHUNK_SIZE) {
        const kids = store.children("b:" + meeting);
        const after = lastChunk?.sk ?? (kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined);
        chunks.push(freshBlock(store, "transcript", "b:" + meeting, keyBetween(after, undefined), now, { segments: [] }));
        fresh.add(chunks.length - 1);
      }
      const ci = chunks.length - 1;
      segsOf(ci).push(seg);
      location.set(seg.id, ci);
      dirty.add(ci);
    }
    for (const ci of [...dirty].sort((a, b) => a - b)) {
      const c = chunks[ci]!;
      const segs = [...(c.props?.segments ?? [])].sort(segmentOrder);
      if (fresh.has(ci)) {
        c.props = { ...(c.props ?? {}), segments: segs };
        tx.put({ kind: "block", data: c });
      } else tx.update(c.id, (b) => { b.props = { ...(b.props ?? {}), segments: segs }; });
    }
    const ends = incoming.filter((s) => s.t !== "").map((s) => s.e);
    if (ends.length) {
      const end = Math.max(...ends);
      tx.update(meeting, (b) => {
        const m = structuredClone(b.props?.meeting ?? { status: "ready" as const });
        m.duration = Math.max(m.duration ?? 0, end);
        b.props = { ...(b.props ?? {}), meeting: m };
      });
    }
  }, { undoable: false });
}

/** Ersetzt das ganze Transkript (finaler Durchlauf nach der Aufnahme). */
export function replaceTranscript(store: WorkspaceStore, meeting: string, segments: readonly TranscriptSegment[], engine?: string) {
  if (store.blocks.get(meeting)?.type !== "meeting") return;
  store.transact("Transcript", (tx) => {
    const now = store.now();
    const old = transcriptChunks(store, meeting);
    for (const c of old) tx.remove(keyOf("block", c.id));
    const sorted = [...segments].sort(segmentOrder);
    const parts: TranscriptSegment[][] = [];
    for (let i = 0; i < sorted.length; i += TRANSCRIPT_CHUNK_SIZE) parts.push(sorted.slice(i, i + TRANSCRIPT_CHUNK_SIZE));
    const kids = store.children("b:" + meeting).filter((id) => !old.some((c) => c.id === id));
    const after = kids.length ? store.blocks.get(kids[kids.length - 1]!)?.sk : undefined;
    const keys = keysBetween(parts.length, after, undefined);
    // App und Server schreiben dieselbe Sprachnotiz oft gleichzeitig ab. Mit fester Kennung ist das erste Transkript auf
    // allen Geräten derselbe Block (der jüngere Stand gilt), sonst stünde der Text nach dem Sync doppelt da.
    const first = old.length === 0 && meetingInfo(store, meeting)?.voiceNote === true;
    parts.forEach((part, i) => {
      const block = freshBlock(store, "transcript", "b:" + meeting, keys[i]!, now, { segments: part });
      const shared = first ? derivedID("voice-transcript-v1", meeting, String(i)) : undefined;
      if (shared && !store.blocks.has(shared) && !store.persistence?.tombstone(keyOf("block", shared))) block.id = shared;
      tx.put({ kind: "block", data: block });
    });
    tx.update(meeting, (b) => {
      const m = structuredClone(b.props?.meeting ?? { status: "ready" as const });
      if (engine !== undefined) m.engine = engine;
      if (sorted.length) m.duration = Math.max(m.duration ?? 0, ...sorted.map((s) => s.e));
      b.props = { ...(b.props ?? {}), meeting: m };
    });
    nameVoiceNote(store, tx, meeting, sorted);
  }, { undoable: false });
}

/**
 * Gibt einer schon transkribierten Sprachnotiz nachträglich ihren Namen (alte „Watch recording.m4a“). Schreibt nur,
 * wenn der Titel noch der von Based vergebene ist. `true`, wenn umbenannt wurde.
 */
export function renameVoiceNote(store: WorkspaceStore, meeting: string): boolean {
  const block = store.blocks.get(meeting);
  if (block?.type !== "meeting" || !isGeneratedVoiceTitle(plainText(block.text))) return false;
  const segments = meetingTranscript(store, meeting, false);
  if (!segments.length) return false;
  store.transact("Name voice note", (tx) => nameVoiceNote(store, tx, meeting, segments), { undoable: false });
  return !isGeneratedVoiceTitle(plainText(store.blocks.get(meeting)?.text));
}

/** Eine Sprachnotiz heißt nach dem, was gesagt wurde. Ein eigener Titel bleibt, je für die Seite und die Aufnahme. */
function nameVoiceNote(store: WorkspaceStore, tx: Tx, meeting: string, segments: readonly TranscriptSegment[]) {
  const block = store.blocks.get(meeting);
  const said = segments.map((s) => s.t.trim()).join(" ").replace(/\s+/g, " ").trim();
  if (!block || !said || !isGeneratedVoiceTitle(plainText(block.text))) return;
  const title = captureTextParts(said).title.replace(/[.,;:]$/, "");
  const page = store.containingPage(meeting);
  const rename = (b: Block) => { b.text = title; };
  tx.update(meeting, (b) => {
    rename(b);
    b.props = { ...(b.props ?? {}), meeting: { ...(b.props?.meeting ?? { status: "ready" as const }), voiceNote: true } };
  });
  if (page && isGeneratedVoiceTitle(plainText(store.blocks.get(page)?.text))) tx.update(page, rename);
}

/** Segmente an Ort und Stelle ändern; `f` liefert `undefined`, um eines zu entfernen. */
export function editTranscript(store: WorkspaceStore, meeting: string, f: (s: TranscriptSegment) => TranscriptSegment | undefined, name = "Edit transcript") {
  store.transact(name, (tx) => {
    for (const c of transcriptChunks(store, meeting)) {
      const old = c.props?.segments ?? [];
      const next = old.map(f).filter((s): s is TranscriptSegment => s !== undefined);
      if (JSON.stringify(next) !== JSON.stringify(old)) tx.update(c.id, (b) => { b.props = { ...(b.props ?? {}), segments: next }; });
    }
  });
}

export function setSegmentSpeaker(store: WorkspaceStore, meeting: string, segmentIDs: readonly string[], speaker: string) {
  const ids = new Set(segmentIDs);
  editTranscript(store, meeting, (s) => (ids.has(s.id) ? { ...s, sp: speaker } : s), "Change speaker");
}

/** Bekannte Sprecher plus ein Standard-Eintrag je benutzter ID, in der Reihenfolge des ersten Auftretens. */
export function mergedSpeakers(known: readonly MeetingSpeaker[], used: readonly string[]): MeetingSpeaker[] {
  const out = [...known];
  const seen = new Set(known.map((s) => s.id));
  const palette = ["blue", "orange", "green", "purple", "pink", "brown", "red", "yellow", "gray"] as const;
  let n = known.filter((s) => s.isMe !== true).length;
  for (const id of used) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (id === ME_SPEAKER) {
      out.unshift({ id, name: "Me", isMe: true, color: "default" });
      continue;
    }
    n += 1;
    out.push({ id, name: id === OTHERS_SPEAKER ? "Others" : `Speaker ${n}`, color: palette[(n - 1) % palette.length]! });
  }
  return out;
}

/** Ergebnis einer Sprechertrennung anwenden: Segmente der Spuren `tracks` bekommen den Sprecher des Abschnitts. */
export function applySpeakerTurns(store: WorkspaceStore, meeting: string, turns: readonly SpeakerTurn[], tracks?: ReadonlySet<AudioTrackRole>) {
  const segs = assignSpeakers(meetingTranscript(store, meeting), turns, tracks);
  const byID = new Map(segs.map((s) => [s.id, s]));
  store.transact("Separate speakers", (tx) => {
    for (const c of transcriptChunks(store, meeting)) {
      const old = c.props?.segments ?? [];
      const next = old.map((s) => byID.get(s.id) ?? s);
      if (JSON.stringify(next) !== JSON.stringify(old)) tx.update(c.id, (b) => { b.props = { ...(b.props ?? {}), segments: next }; });
    }
    tx.update(meeting, (b) => {
      const m = structuredClone(b.props?.meeting ?? { status: "ready" as const });
      m.speakers = mergedSpeakers(m.speakers ?? [], segs.map((s) => s.sp).filter((s): s is string => s !== undefined));
      b.props = { ...(b.props ?? {}), meeting: m };
    });
  });
}

/** `speaker` undefined: alles, was noch niemandem zugeordnet ist („Unknown“), bekommt einen neuen Sprecher mit diesem Namen. */
export function renameSpeaker(store: WorkspaceStore, meeting: string, speaker: string | undefined, name: string) {
  const clean = name.trim();
  if (clean === "") return;
  if (speaker === undefined) {
    if (!meetingTranscript(store, meeting).some((s) => s.sp === undefined)) return;
    const known = meetingInfo(store, meeting)?.speakers ?? [];
    const same = known.find((s) => s.name.toLowerCase() === clean.toLowerCase());
    const id = same?.id ?? "sp-" + newID();
    const made = mergedSpeakers(known, [id]).map((s) => (s.id === id && !same ? { ...s, name: clean } : s));
    moveSpeaker(store, meeting, undefined, id, "Rename speaker", (m) => { m.speakers = made; });
    return;
  }
  updateMeeting(store, meeting, (m) => {
    const list = [...(m.speakers ?? [])];
    const i = list.findIndex((s) => s.id === speaker);
    if (i >= 0) list[i] = { ...list[i]!, name: clean };
    else list.push({ id: speaker, name: clean });
    m.speakers = list;
  }, { name: "Rename speaker" });
}

/** Zwei Bezeichnungen sind dieselbe Person: `from` (undefined: „Unknown“) wird überall zu `into`. */
export function mergeSpeakers(store: WorkspaceStore, meeting: string, from: string | undefined, into: string) {
  if (from === into) return;
  moveSpeaker(store, meeting, from, into, "Merge speakers", (m) => { if (m.speakers) m.speakers = m.speakers.filter((s) => s.id !== from); });
}

function moveSpeaker(store: WorkspaceStore, meeting: string, from: string | undefined, into: string, name: string, edit: (m: MeetingInfo) => void) {
  store.transact(name, (tx) => {
    for (const c of transcriptChunks(store, meeting)) {
      const old = c.props?.segments ?? [];
      if (!old.some((s) => s.sp === from)) continue;
      tx.update(c.id, (b) => { b.props = { ...(b.props ?? {}), segments: old.map((s) => (s.sp === from ? { ...s, sp: into } : s)) }; });
    }
    tx.update(meeting, (b) => {
      const m = structuredClone(b.props?.meeting ?? { status: "ready" as const });
      edit(m);
      b.props = { ...(b.props ?? {}), meeting: m };
    });
  });
}

// MARK: Notizen

/** Merkt sich an einer Notiz die Aufnahmezeit, zu der sie geschrieben wurde (Klick → ab da abspielen). */
export function stampNote(store: WorkspaceStore, id: string, time: number) {
  const b = store.blocks.get(id);
  if (!b || b.props?.meetingTime !== undefined) return;
  store.transact("Note time", (tx) => tx.update(id, (x) => { x.props = { ...(x.props ?? {}), meetingTime: time }; }), { undoable: false });
}

/** Typen, deren Text Notizen sind (Swift `isTextEditable`). */
const NOTE_TYPES = new Set(["text", "heading1", "heading2", "heading3", "heading4", "bulletedList", "numberedList", "todo", "toggle", "quote", "callout", "code"]);

/**
 * Notizen dieses Meetings unter `ids`, die noch keine Zeit tragen, nicht leer sind und nach `since` (Swift-Datum)
 * angelegt wurden – die stempelt der Aufnahmedienst mit der aktuellen Aufnahmezeit.
 */
export function unstampedNotes(store: WorkspaceStore, meeting: string, ids: Iterable<string>, since: number, skip?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined || b.props?.meetingTime !== undefined || !NOTE_TYPES.has(b.type)) continue;
    if (skip?.has(id) || b.createdAt < since || plainText(b.text).trim() === "") continue;
    if (meetingContaining(store, id) !== meeting) continue;
    const notes = findMeetingSection(store, meeting, "notes");
    if (!notes || !isUnder(store, id, notes)) continue;
    out.push(id);
  }
  return out;
}

function isUnder(store: WorkspaceStore, id: string, ancestor: string): boolean {
  let p = store.blocks.get(id)?.parent;
  for (let n = 0; p?.startsWith("b:") && n < 10_000; n++) {
    const up = p.slice(2);
    if (up === ancestor) return true;
    p = store.blocks.get(up)?.parent;
  }
  return false;
}

/** Notizen mit Zeitstempel, nach Zeit (für „In the recording“). */
export function stampedNotes(store: WorkspaceStore, meeting: string): { id: string; time: number; text: string }[] {
  const section = findMeetingSection(store, meeting, "notes");
  if (!section) return [];
  return store.descendants(section).map((id) => store.blocks.get(id))
    .filter((b): b is Block => b !== undefined && b.trashedAt === undefined && b.props?.meetingTime !== undefined && plainText(b.text).trim() !== "")
    .map((b) => ({ id: b.id, time: b.props!.meetingTime!, text: plainText(b.text).trim() }))
    .sort((a, b) => a.time - b.time);
}

/** Klartext des Notiz-Abschnitts, mit Aufnahmezeit, wo eine Notiz gestempelt ist. */
export function meetingNotesText(store: WorkspaceStore, meeting: string): string {
  const section = findMeetingSection(store, meeting, "notes");
  if (!section) return "";
  const out: string[] = [];
  for (const id of store.descendants(section)) {
    const b = store.blocks.get(id);
    if (!b || b.trashedAt !== undefined) continue;
    const t = plainText(b.text).trim();
    if (t === "") continue;
    out.push((b.props?.meetingTime !== undefined ? `[${timecode(b.props.meetingTime)}] ` : "") + t);
  }
  return out.join("\n");
}

// MARK: Kontext

export function addMeetingContext(store: WorkspaceStore, meeting: string, item: Omit<MeetingContextItem, "id"> & { id?: string }) {
  updateMeeting(store, meeting, (m) => {
    if (item.kind === "page" && m.context?.some((c) => c.kind === "page" && c.pageID === item.pageID)) return;
    m.context = [...(m.context ?? []), { ...item, id: item.id ?? newID() } as MeetingContextItem];
  }, { name: "Add context" });
}

export function removeMeetingContext(store: WorkspaceStore, meeting: string, itemID: string) {
  updateMeeting(store, meeting, (m) => {
    if (m.context) m.context = m.context.filter((c) => c.id !== itemID);
  }, { name: "Remove context" });
}

/** Text von allem, was als Kontext angehängt ist (verlinkte Seiten als Markdown), höchstens `limit` Zeichen. */
export function meetingContextText(store: WorkspaceStore, meeting: string, limit = 40_000): string {
  const info = meetingInfo(store, meeting);
  if (!info) return "";
  const parts: string[] = [];
  if (info.attendees?.length) parts.push("Attendees: " + info.attendees.join(", "));
  const exporter = new MarkdownExporter(store);
  for (const item of info.context ?? []) {
    switch (item.kind) {
      case "page":
        if (item.pageID && store.blocks.has(item.pageID)) parts.push(exporter.export(item.pageID));
        break;
      case "text":
        if (item.text) parts.push(item.text);
        break;
      case "url":
        parts.push([item.title, item.text].filter((x) => x !== undefined).join(" — "));
        break;
      case "file":
        parts.push("File: " + (item.title ?? item.asset?.name ?? "") + (item.text !== undefined ? "\n" + item.text : ""));
        break;
    }
  }
  const joined = parts.join("\n\n");
  return joined.length > limit ? joined.slice(0, limit) : joined;
}

/** Begriffe für Erkennung und Zusammenfassung: Vokabular, Teilnehmer, benannte Sprecher, Kontextseiten, Namen im Kontext. */
export function meetingVocabulary(store: WorkspaceStore, meeting: string, limit = 100): string[] {
  const info = meetingInfo(store, meeting);
  if (!info) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (w: string) => {
    const t = w.trim();
    if (t === "" || t.length > 60 || seen.has(t.toLowerCase())) return;
    seen.add(t.toLowerCase());
    out.push(t);
  };
  (info.vocabulary ?? []).forEach(add);
  (info.attendees ?? []).forEach(add);
  (info.speakers ?? []).filter((s) => !s.name.startsWith("Speaker ") && s.isMe !== true && s.id !== OTHERS_SPEAKER).forEach((s) => add(s.name));
  for (const item of info.context ?? []) {
    if (item.kind === "page" && item.pageID) {
      const t = plainText(store.blocks.get(item.pageID)?.text).trim();
      if (t) add(t);
    }
  }
  vocabularyFromContext(meetingContextText(store, meeting)).forEach(add);
  return out.slice(0, limit);
}

// MARK: Zusammenfassung

/** Von der KI geschriebenes Markdown in den Zusammenfassungs-Abschnitt (ersetzt den bisherigen Inhalt). */
export function applyMeetingSummary(store: WorkspaceStore, meeting: string, markdown: string, engine?: string) {
  const section = meetingSection(store, meeting, "summary");
  const items = new MarkdownImporter({ lenient: true }).parse(markdown);
  store.transact("Meeting summary", (tx) => {
    const now = store.now();
    // Seiten und Datenbanken im alten Text kommen samt Inhalt in den Papierkorb, der Rest wird ersetzt.
    store.deleteBlocksIn(tx, store.children("b:" + section).filter((id) => store.blocks.get(id)?.trashedAt === undefined));
    insertMarkdown(store, tx, items, "b:" + section, now);
    tx.update(meeting, (b) => {
      const m = structuredClone(b.props?.meeting ?? { status: "ready" as const });
      m.summary = "done";
      if (engine !== undefined) m.summaryEngine = engine;
      else delete m.summaryEngine;
      if (m.error?.startsWith("Summary failed")) delete m.error;
      b.props = { ...(b.props ?? {}), meeting: m };
    });
  }, { undoable: false });
}

function insertMarkdown(store: WorkspaceStore, tx: Tx, items: readonly MarkdownBlock[], parent: string, now: number) {
  const keys = keysBetween(items.length, undefined, undefined);
  items.forEach((it, i) => {
    const props: BlockProps = { ...it.props };
    if (it.linkTarget !== undefined) props.linkTarget = it.linkTarget;
    const b = freshBlock(store, it.type, parent, keys[i]!, now, props, toRichText(it.text));
    tx.put({ kind: "block", data: b });
    if (it.children.length) insertMarkdown(store, tx, it.children, "b:" + b.id, now);
  });
}

/** Text des Zusammenfassungs-Abschnitts (für Zitate „Jump to“). */
export function meetingSummaryTexts(store: WorkspaceStore, meeting: string): string[] {
  const section = findMeetingSection(store, meeting, "summary");
  if (!section) return [];
  return store.descendants(section).map((id) => store.blocks.get(id)).filter((b): b is Block => b !== undefined && b.trashedAt === undefined)
    .map((b) => plainText(b.text)).filter((t) => t !== "");
}
