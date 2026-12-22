// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Neu laden, Absturz oder geschlossener Tab mitten in einer Aufnahme: der Meeting-Block blieb für immer auf „Recording“
// bzw. „Processing“ stehen, ohne dass noch jemand aufnahm. Dieses Gerät merkt sich, woran es gerade arbeitet; der
// nächste Start bringt genau diese Blöcke in einen wahren Zustand. Ob ein anderer Tab noch daran sitzt, sagt eine
// Web-Lock-Sperre je Meeting (der Browser gibt sie beim Schließen frei). Aufnahmen anderer Geräte bleiben unberührt.
import { meetingInfo, meetingTranscript, setMeetingStatus, updateMeeting, type WorkspaceStore } from "@based/core";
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

/** Was ein früherer Start liegen ließ, einmal in Ordnung bringen. Ohne Web Locks lässt sich ein anderer Tab nicht ausschließen: nichts tun. */
export async function recoverMeetings(heal: (m: ActiveMeeting) => Promise<void>, locks: Locks | undefined = deviceLocks()): Promise<void> {
  if (!locks) return;
  for (const m of activeMeetings.get()) {
    await locks.request(lockName(m.meeting), { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      await heal(m);
      activeMeetings.set(activeMeetings.get().filter((x) => x.meeting !== m.meeting));
    }).catch(() => undefined); // Seite gerade nicht zu öffnen: beim nächsten Start noch einmal
  }
}

export const RECORDING_LOST = "The recording was interrupted because Based was reloaded or closed. Its audio was not saved; your notes are still here.";

/** `true`: der Ton ist gespeichert, nur das Transkript fehlt noch (der Host holt es nach). */
export function settleInterrupted(store: WorkspaceStore, id: string): boolean {
  const info = meetingInfo(store, id);
  if (!info || store.isReadOnly) return false;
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
