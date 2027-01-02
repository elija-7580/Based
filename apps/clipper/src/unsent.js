// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Clips, die noch nicht in Based sind. Jeder liegt vor dem ersten Aufruf im lokalen Speicher der Erweiterung und geht
// erst nach der Antwort von Based: weder ein Netzausfall noch ein beendeter Hintergrund verliert ihn.
// Je Clip ein eigener Schlüssel, damit gleichzeitige Clips einander nicht überschreiben.

const PREFIX = "clip:";

/** Älteste zuerst. */
export async function unsentClips(storage) {
  const all = await storage.get(null);
  return Object.entries(all).filter(([key]) => key.startsWith(PREFIX)).map(([, entry]) => entry).sort((a, b) => a.at - b.at);
}

export async function readClip(storage, id) {
  return (await storage.get(PREFIX + id))[PREFIX + id];
}

export async function keepClip(storage, entry) {
  try {
    await storage.set({ [PREFIX + entry.id]: entry });
  } catch {
    throw new Error("There is no room for another unsaved clip. Save or discard the waiting ones first.");
  }
}

export const dropClip = (storage, id) => storage.remove(PREFIX + id);
