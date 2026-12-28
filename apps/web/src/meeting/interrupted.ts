// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Neu laden, Absturz oder geschlossener Tab mitten in einer Aufnahme: der Meeting-Block blieb für immer auf „Recording“
// bzw. „Processing“ stehen, ohne dass noch jemand aufnahm. Dieses Gerät merkt sich, woran es gerade arbeitet; der
// nächste Start bringt genau diese Blöcke in einen wahren Zustand. Ob ein anderer Tab noch daran sitzt, sagt eine
// Web-Lock-Sperre je Meeting (der Browser gibt sie beim Schließen frei). Aufnahmen anderer Geräte bleiben unberührt.
//
// Der Ton liegt seit 22.12. schon während der Aufnahme stückweise auf dem Gerät (`tapeCapture`); `restoreTracks` legt ihn
// beim nächsten Start in den Block, `settleInterrupted` sagt, bis wohin er reicht.
import type { CaptureFactory } from "@based/brain/meeting";
import { addMeetingTrack, meetingInfo, meetingTranscript, recordingCutNote, setMeetingStatus, timecode, updateMeeting, type MeetingTrack, type WorkspaceStore } from "@based/core";
import { journalRecording, RECORDING_UNKEPT, type RecoveredTrack } from "../capture/recordingJournal.js";
import { whenReleased } from "../shell/leftoverLock.js";
import { activeMeetings } from "../shell/storage.js";

export interface ActiveMeeting { page: string; meeting: string }
type Locks = Pick<LockManager, "request">;
const deviceLocks = (): Locks | undefined => (globalThis.navigator as Navigator | undefined)?.locks;
const lockName = (meeting: string) => "based-meeting:" + meeting;

let leaving = false;
globalThis.addEventListener?.("pagehide", () => { leaving = true; });
globalThis.addEventListener?.("pageshow", () => { leaving = false; });

/** Dieser Tab arbeitet an dem Meeting; die Antwort beendet das (auch mehrfach aufrufbar). */
export function holdMeeting(m: ActiveMeeting, locks: Locks | undefined = deviceLocks()): () => void {
  activeMeetings.set([...activeMeetings.get().filter((x) => x.meeting !== m.meeting), m]);
  let release: () => void = () => undefined;
  const until = new Promise<void>((r) => { release = r; });
  void locks?.request(lockName(m.meeting), () => until).catch(() => undefined);
  return () => {
    // Beim Neuladen bricht der Browser die laufende Anfrage ab: das ist kein Ende der Arbeit, der nächste Start holt sie nach.
    if (leaving) return;
    release();
    activeMeetings.set(activeMeetings.get().filter((x) => x.meeting !== m.meeting));
  };
}

/** Aufnahmen, die `tapeCapture` gerade mitschreibt, bis `finish` sagt, welche Dateien im Block angekommen sind. */
export interface Tapes {
  /** Eine Datei der Spur im Asset-Speicher: ihre ID (`undefined`: ließ sich nicht speichern). */
  stored(role: MeetingTrack["role"], asset: string | undefined): void;
  /** Eine Datei, die sich nicht speichern ließ: `undefined`, wenn der Mitschnitt sie ganz hat, sonst die Spur zum Aufheben im Fenster. */
  unkept(t: { role: MeetingTrack["role"]; data: Blob; mime: string; name: string; offset?: number; duration: number }): Promise<RecoveredTrack | undefined>;
  /** Nach dem Stop: gesicherte Spuren löschen, die übrigen liegen lassen (`true`, wenn etwas liegen bleibt). */
  finish(store: WorkspaceStore): Promise<boolean>;
}

/** Schreibt jedes Stück einer Meeting-Aufnahme sofort auf das Gerät, je Spur ein eigener Eintrag. */
export function tapeCapture(capture: CaptureFactory, where: () => { device: string | undefined; page: string | undefined }, started: (t: Tapes) => void): CaptureFactory {
  return (opts) => {
    const { device, page } = where();
    const meeting = opts.meeting;
    if (!device || !page || !meeting) return capture(opts);
    const at = Date.now();
    const tapes = new Map<MeetingTrack["role"], { journal: ReturnType<typeof journalRecording>; assets: (string | undefined)[]; id: string }>();
    started({
      stored(role, asset) { tapes.get(role)?.assets.push(asset); },
      async unkept({ offset = 0, ...t }) {
        const tape = tapes.get(t.role);
        // Mit der Kennung des Mitschnitts: was von ihm noch da ist, kommt dann nicht als zweite Spur dazu.
        return await tape?.journal.holds() ? undefined : { ...t, id: tape?.id ?? globalThis.crypto.randomUUID(), page, meeting: meeting.id, offset: meeting.offset + offset };
      },
      async finish(store) {
        const inBlock = new Set((meetingInfo(store, meeting.id)?.tracks ?? []).map((t) => t.asset.id));
        let left = false;
        for (const { journal, assets } of tapes.values()) {
          if (assets.length && assets.every((a) => a !== undefined && inBlock.has(a))) await journal.discard();
          else { left = true; await journal.close(); }
        }
        return left;
      },
    });
    return capture({
      ...opts,
      onChunk(c) {
        let tape = tapes.get(c.role);
        const id = globalThis.crypto.randomUUID();
        if (!tape) tapes.set(c.role, tape = { id, journal: journalRecording(device, id, at, { page, meeting: meeting.id, role: c.role, offset: meeting.offset }, () => opts.onWarning?.(RECORDING_UNKEPT)), assets: [] });
        tape.journal.append(c.data as Blob, c.end, c.start);
        opts.onChunk(c);
      },
    });
  };
}

/** Was ein früherer Start liegen ließ, einmal in Ordnung bringen. Ohne Web Locks lässt sich ein anderer Tab nicht ausschließen: nichts tun. */
export async function recoverMeetings(heal: (m: ActiveMeeting) => Promise<void>, locks: Locks | undefined = deviceLocks(), journaled: readonly ActiveMeeting[] = [], wait?: number): Promise<void> {
  if (!locks) return;
  const active = activeMeetings.get();
  // Gewartet wird nebeneinander (ein Meeting in einem anderen Fenster hält die übrigen nicht auf), geheilt nacheinander.
  let turn: Promise<unknown> = Promise.resolve();
  await Promise.all([...active, ...journaled.filter((j) => !active.some((a) => a.meeting === j.meeting))].map((m) =>
    whenReleased(locks, lockName(m.meeting), async () => {
      const mine = turn.then(() => heal(m));
      turn = mine.catch(() => undefined);
      await mine;
      activeMeetings.set(activeMeetings.get().filter((x) => x.meeting !== m.meeting));
    }, wait).catch(() => undefined))); // Seite gerade nicht zu öffnen: beim nächsten Start noch einmal
}

export const RECORDING_LOST = "The recording was interrupted because Based was reloaded or closed. Its audio was not saved; your notes are still here.";

/** Der Ton liegt noch auf dem Gerät, ließ sich aber nicht in den Workspace legen (z. B. Speicher voll). */
export const RECORDING_KEPT = "This recording isn't saved in your workspace yet. Based keeps it on this device and tries again.";

/**
 * Gesicherte Spuren in den Block legen. Eine Datei, die schon dort ist (Abbruch zwischen Speichern und Aufräumen), kommt
 * kein zweites Mal dazu: die Kennung ist der Hash des Inhalts. `added`: neue Spuren, `failed`: der Ton bleibt liegen.
 */
export async function restoreTracks(store: WorkspaceStore, id: string, tracks: readonly RecoveredTrack[], save: (t: RecoveredTrack) => Promise<MeetingTrack["asset"]>):
  Promise<{ added: number; saved: string[]; failed: boolean }> {
  const out = { added: 0, saved: [] as string[], failed: false };
  // Eine Spur kann aus mehreren Dateien bestehen: gespeichert ist sie erst mit allen.
  const saved = new Set(tracks.map((t) => t.id));
  for (const t of tracks) {
    try {
      const asset = await save(t);
      if (!meetingInfo(store, id)?.tracks?.some((x) => x.asset.id === asset.id && x.role === t.role && x.offset === t.offset)) {
        addMeetingTrack(store, id, { role: t.role, asset, offset: t.offset, duration: Math.round(t.duration * 100) / 100 });
        out.added++;
      }
    } catch {
      saved.delete(t.id);
      out.failed = true;
      // „Continue recording“ beginnt hinter dem, was noch nachkommt.
      updateMeeting(store, id, (m) => { m.duration = Math.max(m.duration ?? 0, t.offset + t.duration); }, { name: "Recording", undoable: false });
    }
  }
  out.saved = [...saved];
  return out;
}

/** `true`: der Ton ist gespeichert, nur das Transkript fehlt noch (der Host holt es nach). */
export function settleInterrupted(store: WorkspaceStore, id: string, restored: { added: number; saved: readonly string[]; failed: boolean } = { added: 0, saved: [], failed: false }): boolean {
  const info = meetingInfo(store, id);
  if (!info || store.isReadOnly) return false;
  const running = info.status === "recording" || info.status === "paused";
  if (restored.failed || restored.added > 0 || (restored.saved.length > 0 && running)) {
    // Abgerissen war sie nur, wenn der Block noch aufnahm; nach einem Stop fehlte bloß das Speichern oder Aufräumen.
    const cut = running && restored.added > 0;
    if (restored.saved.length > 0) updateMeeting(store, id, (m) => { m.transcribePending = true; }, { name: "Transcribe later", undoable: false });
    setMeetingStatus(store, id, info.tracks?.length ? "done" : "failed");
    const note = restored.failed ? RECORDING_KEPT : cut ? recordingCutNote(timecode(info.duration ?? 0)) : undefined;
    if (note) updateMeeting(store, id, (m) => { m.error = note; }, { name: "Recording interrupted", undoable: false });
    return restored.saved.length > 0;
  }
  const saved = (info.tracks?.length ?? 0) > 0;
  if ((info.status === "processing" || info.status === "failed") && saved) {
    const missing = meetingTranscript(store, id).length === 0;
    if (missing) updateMeeting(store, id, (m) => { m.transcribePending = true; }, { name: "Transcribe later", undoable: false });
    setMeetingStatus(store, id, "done");
    return missing;
  }
  if (info.status !== "recording" && info.status !== "paused" && info.status !== "processing") return false;
  // Erst der Zustand, dann der Grund: „done“ räumt einen alten Fehler weg.
  setMeetingStatus(store, id, saved ? "done" : "failed");
  updateMeeting(store, id, (m) => { m.error = RECORDING_LOST; }, { name: "Recording interrupted", undoable: false });
  return false;
}
