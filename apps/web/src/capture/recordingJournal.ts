// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Abnahme Runde 2 (22.12.2026): Eine Sprachaufnahme lag bis „Stop“ nur im Arbeitsspeicher. Wurde die App mitten in
// der Aufnahme beendet (Anruf, Akku, weggewischt, Absturz), war sie weg. Hier wird jedes Stück, das der
// MediaRecorder liefert (jede Sekunde), sofort in eine eigene IndexedDB auf dem Gerät geschrieben. Nach dem
// nächsten Start setzt `recoverRecordings` die Stücke wieder zusammen: die Aufnahme bis zum letzten gesicherten
// Stück. webm und fragmentiertes mp4 (Safari) bleiben abspielbar, wenn das Ende fehlt.
// Nur lokal, an den Geräteknoten gebunden; nichts davon gehört zum Workspace oder zum Sync. Gesichert wird nach
// bestem Können: ein Fehler der Datenbank darf die Aufnahme selbst nie stören.
//
// Seit 22.12. auch für Meetings: je Spur (Mikrofon, Systemton) ein eigener Eintrag mit `meeting` (Seite, Block, Beginn
// im Meeting). Die Sprachnotizen sehen diese Einträge nicht; meeting/interrupted.ts legt sie in ihren Block.

import type { AudioTrackRole } from "@based/core";
import { wavPieces } from "../meeting/nativeSystemAudio.js";
import { idbMissing } from "../shell/idbMissing.js";
import { whenReleased } from "../shell/leftoverLock.js";

const DB = "based-recording-journal-v1";
const lockName = (id: string) => "based-recording:" + id;

/** Wohin die Spur einer Meeting-Aufnahme gehört. */
export interface MeetingTape { page: string; meeting: string; role: AudioTrackRole; /** Beginn im Meeting (Sekunden). */ offset: number }
interface Meta { id: string; device: string; at: number; mime: string; meeting?: MeetingTape }
interface Chunk { id: string; seq: number; data: ArrayBuffer; /** Ende des Stücks. */ seconds: number; start?: number }
export interface RecoveredRecording { id: string; at: number; file: File; duration: number }
export interface RecoveredTrack extends MeetingTape { id: string; data: Blob; mime: string; name: string; duration: number }

let opened: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("meta", { keyPath: "id" });
      req.result.createObjectStore("chunks", { keyPath: ["id", "seq"] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = undefined; reject(req.error ?? new Error("IndexedDB")); };
  }));
}

async function run<T>(mode: IDBTransactionMode, body: (meta: IDBObjectStore, chunks: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  const db = await database();
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(["meta", "chunks"], mode);
    const req = body(tx.objectStore("meta"), tx.objectStore("chunks"));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("IndexedDB"));
  });
}

const range = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]);
const extension = (mime: string) => (mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : mime.includes("wav") ? "wav" : "webm");

/** Satz dazu, während die Aufnahme läuft. */
export const RECORDING_UNKEPT = "This recording is only in memory. Stop to save it.";

/** Aufnahmen, die in diesem Fenster gerade laufen (für Browser ohne Web Locks). */
const live = new Set<string>();

/**
 * Beginnt das Mitschreiben einer Aufnahme. `append` kehrt sofort zurück und schreibt der Reihe nach; `discard`
 * löscht alles, sobald die Aufnahme an anderer Stelle sicher ist (im Workspace oder vom Nutzer verworfen).
 * Ohne `device` (Gast) oder ohne IndexedDB wird nichts geschrieben. `onLost`: einmal, sobald sich ein Stück nicht sichern
 * ließ (Platte voll) – ab da liegt die Aufnahme nur im Arbeitsspeicher, und wer aufnimmt, soll es erfahren.
 */
export function journalRecording(device: string | undefined, id: string, at: number, meeting?: MeetingTape, onLost?: () => void) {
  const usable = !!device && typeof indexedDB !== "undefined";
  let seq = 0, started = false, lost = false;
  let chain: Promise<unknown> = Promise.resolve();
  let release: (() => void) | undefined;
  if (usable) {
    live.add(id);
    // Solange die Aufnahme läuft, hält dieses Fenster eine Sperre: ein zweites Fenster stellt sie nicht „wieder her“.
    void navigator.locks?.request(lockName(id), () => new Promise<void>(resolve => { release = resolve; })).catch(() => undefined);
  }
  const done = () => { live.delete(id); release?.(); release = undefined; };
  return {
    append(data: Blob, seconds: number, start?: number) {
      if (!usable || !data.size) return;
      const n = seq++;
      const mime = (data.type || "audio/webm").split(";")[0]!;
      chain = chain.then(async () => {
        const bytes = await data.arrayBuffer();
        await run("readwrite", (meta, chunks) => {
          if (!started) meta.put({ id, device: device!, at, mime, ...(meeting ? { meeting } : {}) } satisfies Meta);
          chunks.put({ id, seq: n, data: bytes, seconds, ...(start === undefined ? {} : { start }) } satisfies Chunk);
          return undefined;
        });
        started = true;
      }).catch(() => {
        if (lost) return;
        lost = true;
        onLost?.();
      });
    },
    /** Liegt die ganze Aufnahme auf dem Gerät? Nachgezählt: Auf einer vollen Platte löscht der Browser manchmal alles, was schon stand. */
    async holds(): Promise<boolean> {
      await chain;
      return usable && !lost && seq > 0 && await run<number>("readonly", (_, chunks) => chunks.count(range(id))).catch(() => 0) === seq;
    },
    /** Die Aufnahme ist zu Ende; die Stücke bleiben, bis `discardRecording` sie löscht. */
    async close() { await chain; done(); },
    async discard() { await chain; done(); await discardRecording(id); },
  };
}

export async function discardRecording(id: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  await run("readwrite", (meta, chunks) => { meta.delete(id); chunks.delete(range(id)); return undefined; }).catch(() => undefined);
}

async function idle(id: string): Promise<boolean> {
  if (live.has(id)) return false;
  if (!navigator.locks) return true;
  return await whenReleased(navigator.locks, lockName(id), async () => true) ?? false;
}

async function kept(device: string | undefined): Promise<Meta[]> {
  if (!device || typeof indexedDB === "undefined") return [];
  if (!opened && await idbMissing(DB)) return [];
  const metas = (await run<Meta[]>("readonly", meta => meta.getAll() as IDBRequest<Meta[]>).catch(() => undefined)) ?? [];
  return metas.filter(m => m.device === device).sort((a, b) => a.at - b.at);
}

const WAV_HEADER = 44;

/** Die Stücke als Datei (Systemton: eine oder mehrere, wie nach dem Stop); `undefined`, solange die Aufnahme läuft oder wenn nichts gesichert wurde (dann ist der Eintrag weg). */
async function assemble(m: Meta, limit?: number): Promise<{ data: Blob; start: number; duration: number }[] | undefined> {
  if (!(await idle(m.id).catch(() => false))) return undefined;
  // Nicht lesbar ist nicht leer: der Eintrag bleibt für den nächsten Versuch.
  const chunks = await run<Chunk[]>("readonly", (_, c) => c.getAll(range(m.id)) as IDBRequest<Chunk[]>).catch(() => undefined);
  if (!chunks) return undefined;
  if (!chunks.some(c => c.data.byteLength)) { await discardRecording(m.id); return undefined; }
  // Der Systemton der Mac-App kommt als je eine kleine WAV-Datei: Köpfe weg, ein Kopf je fertiger Datei.
  const wav = m.mime === "audio/wav" ? chunks.filter(c => c.data.byteLength > WAV_HEADER) : [];
  if (wav.length) return wavPieces(
    wav.map((c, i) => ({ start: c.start ?? wav[i - 1]?.seconds ?? 0, end: c.seconds, pcm: new Int16Array(c.data, WAV_HEADER) })),
    new DataView(wav[0]!.data).getUint32(24, true), limit);
  return [{ data: new Blob(chunks.map(c => c.data), { type: m.mime }), start: 0, duration: Math.max(chunks[chunks.length - 1]!.seconds, 0.01) }];
}

/** Unterbrochene Sprachaufnahmen dieses Geräts, älteste zuerst. Laufende (auch anderer Fenster) und Meetings fehlen. */
export async function recoverRecordings(device: string | undefined): Promise<RecoveredRecording[]> {
  const out: RecoveredRecording[] = [];
  for (const m of await kept(device)) {
    if (m.meeting) continue;
    const [r] = await assemble(m, Infinity) ?? []; // eine Notiz ist eine Datei
    if (!r) continue;
    const file = new File([r.data], "Voice note · " + new Date(m.at).toLocaleTimeString() + "." + extension(m.mime), { type: m.mime, lastModified: m.at });
    out.push({ id: m.id, at: m.at, file, duration: r.duration });
  }
  return out;
}

/** Meetings, von denen hier noch Aufnahmen liegen (auch laufende). */
export async function journaledMeetings(device: string | undefined): Promise<{ page: string; meeting: string }[]> {
  const seen = new Map<string, { page: string; meeting: string }>();
  for (const { meeting: t } of await kept(device)) if (t) seen.set(t.meeting, { page: t.page, meeting: t.meeting });
  return [...seen.values()];
}

/** Die gesicherten Spuren eines Meetings, älteste zuerst. */
export async function recoverMeetingTracks(device: string | undefined, meeting: string): Promise<RecoveredTrack[]> {
  const out: RecoveredTrack[] = [];
  for (const m of await kept(device)) {
    if (m.meeting?.meeting !== meeting) continue;
    for (const p of await assemble(m) ?? []) {
      out.push({ ...m.meeting, id: m.id, mime: m.mime, name: trackName(m.meeting.role, m.mime), data: p.data, offset: m.meeting.offset + p.start, duration: p.duration });
    }
  }
  return out;
}

/** Dateiname einer Meeting-Spur. */
export const trackName = (role: AudioTrackRole, mime: string) => (role === "system" ? "system" : "microphone") + "." + extension(mime);

/** Den Block gibt es nicht mehr: die Aufnahme wird zur Sprachnotiz, die der nächste Start zum Sichern anbietet. */
export async function offerAsVoiceNote(id: string): Promise<void> {
  const m = await run<Meta>("readonly", meta => meta.get(id) as IDBRequest<Meta>).catch(() => undefined);
  if (!m?.meeting) return;
  const { meeting: _, ...note } = m;
  await run("readwrite", meta => { meta.put(note); return undefined; }).catch(() => undefined);
}
