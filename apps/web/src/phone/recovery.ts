// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isGuest } from "../shell/guest.js";
import { indexedDBKV } from "../shell/secrets.js";
import { deviceNode } from "../shell/storage.js";
import type { saveCapture } from "../inbox/capture.js";

type Note = Parameters<typeof saveCapture>[1];
// Temporary, owner-only recovery slot. Never overwrite another tab's recording.
const drafts = indexedDBKV("based-phone-voice-v1");
const key = () => isGuest() ? undefined : deviceNode.get();

export async function recoverVoice(): Promise<Note | undefined> {
  const device = key();
  if (!device) return;
  const note = await drafts.get(device) as Note | undefined;
  if (note?.source === "inbox" && note.file instanceof File && note.file.type.startsWith("audio/") &&
      typeof note.id === "string" && Number.isFinite(note.at)) return note;
}

export async function stageVoice(note: Note) {
  const device = key();
  if (!device || !note.file) return false;
  try { await drafts.add(device, note); return true; }
  catch { return (await recoverVoice().catch(() => undefined))?.id === note.id; }
}

export async function forgetVoice(note: Note) {
  const device = key();
  if (device && note.file && (await recoverVoice())?.id === note.id) await drafts.delete(device);
}
