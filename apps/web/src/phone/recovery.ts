// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isGuest } from "../shell/guest.js";
import { indexedDBKV } from "../shell/secrets.js";
import { deviceNode } from "../shell/storage.js";
import type { saveCapture } from "../inbox/capture.js";
import { discardRecording, recoverRecordings } from "../capture/recordingJournal.js";

type Note = Parameters<typeof saveCapture>[1];
// Temporary, owner-only recovery slot. Never overwrite another tab's recording.
const drafts = indexedDBKV("based-phone-voice-v1");
/**
 * Der Ton liegt als Bytes im Fach, nicht als `File`: WebKit nimmt im privaten Modus keine Dateien in die IndexedDB, und
 * eine daraus gelesene Datei hängt am Eintrag – nach dem Sichern (Eintrag gelöscht) ließ sie sich nicht mehr abspielen.
 * Einträge früherer Versionen enthalten noch die Datei selbst (`file`).
 */
interface Slot extends Omit<Note, "file"> { file?: File; audio?: { bytes: ArrayBuffer; name: string; type: string; modified: number } }
const key = () => isGuest() ? undefined : deviceNode.get();

async function staged(): Promise<Note | undefined> {
  const device = key();
  if (!device) return;
  const slot = await drafts.get(device) as Slot | undefined;
  if (!slot) return;
  const { audio, ...rest } = slot;
  const { file: old } = rest;
  const file = audio ? new File([audio.bytes], audio.name, { type: audio.type, lastModified: audio.modified })
    : old instanceof File ? new File([await old.arrayBuffer()], old.name, { type: old.type, lastModified: old.lastModified }) : undefined;
  if (rest.source === "inbox" && file?.type.startsWith("audio/") && typeof rest.id === "string" && Number.isFinite(rest.at)) return { ...rest, file };
}

/**
 * A finished recording whose save was not confirmed, or (Abnahme Runde 2) a recording that was cut off before Stop:
 * its chunks were written while recording and come back as one file up to the last saved second.
 */
export async function recoverVoice(): Promise<Note | undefined> {
  // Eine nicht mehr lesbare Datei im Fach darf die abgebrochene Aufnahme nicht verdecken.
  const note = await staged().catch(() => undefined);
  if (note) return note;
  const [cut] = await recoverRecordings(key());
  if (cut) return { id: cut.id, source: "inbox", at: cut.at, duration: cut.duration, file: cut.file };
}

export async function stageVoice(note: Note) {
  const device = key();
  if (!device || !note.file) return false;
  const { file, ...rest } = note;
  try { await drafts.add(device, { ...rest, audio: { bytes: await file.arrayBuffer(), name: file.name, type: file.type, modified: file.lastModified } } satisfies Slot); }
  catch { if ((await staged().catch(() => undefined))?.id !== note.id) return false; }
  // The whole file is in the slot now. The chunks written while recording are no longer needed.
  await discardRecording(note.id);
  return true;
}

export async function forgetVoice(note: Note) {
  const device = key();
  if (!note.file) return;
  await discardRecording(note.id);
  // In one step: in between, another window may have put its own recording into the slot.
  if (device) await drafts.deleteIf(device, slot => (slot as Partial<Slot>).id === note.id);
}
