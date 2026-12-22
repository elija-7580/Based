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
const key = () => isGuest() ? undefined : deviceNode.get();

async function staged(): Promise<Note | undefined> {
  const device = key();
  if (!device) return;
  const note = await drafts.get(device) as Note | undefined;
  if (note?.source === "inbox" && note.file instanceof File && note.file.type.startsWith("audio/") &&
      typeof note.id === "string" && Number.isFinite(note.at)) return note;
}

/**
 * A finished recording whose save was not confirmed, or (Abnahme Runde 2) a recording that was cut off before Stop:
 * its chunks were written while recording and come back as one file up to the last saved second.
 */
export async function recoverVoice(): Promise<Note | undefined> {
  const note = await staged();
  if (note) return note;
  const [cut] = await recoverRecordings(key());
  if (cut) return { id: cut.id, source: "inbox", at: cut.at, duration: cut.duration, file: cut.file };
}

export async function stageVoice(note: Note) {
  const device = key();
  if (!device || !note.file) return false;
  try { await drafts.add(device, note); }
  catch { if ((await staged().catch(() => undefined))?.id !== note.id) return false; }
  // The whole file is in the slot now. The chunks written while recording are no longer needed.
  await discardRecording(note.id);
  return true;
}

export async function forgetVoice(note: Note) {
  const device = key();
  if (!note.file) return;
  await discardRecording(note.id);
  if (device && (await staged())?.id === note.id) await drafts.delete(device);
}
