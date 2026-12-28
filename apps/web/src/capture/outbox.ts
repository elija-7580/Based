// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { encodeWav, toMono16k, WHISPER_RATE } from "@based/brain/localmodels";
import { saveCapture } from "../inbox/capture.js";
import type { StoreClient } from "../worker/client.js";

type Entry = { id: string; at: number; node: string } & ({ text: string } | { bytes: ArrayBuffer });
const store = "pending";
export const draftKey = (node: string) => "based.idea.draft.v1." + node;

// Retain the submitted source before decoding. Safari can persist an ArrayBuffer even when Blob support is missing.
function transaction<T>(action: (table: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const db = indexedDB.open("based-idea-outbox", 1);
    db.onupgradeneeded = () => db.result.createObjectStore(store, { keyPath: "id" });
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const connection = db.result;
      try {
        const tx = connection.transaction(store, "readwrite");
        const request = action(tx.objectStore(store));
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error);
      } catch (error) { reject(error); }
      finally { connection.close(); }
    };
  });
}

async function wav(bytes: ArrayBuffer, at: number) {
  const ctx = new OfflineAudioContext(1, 1, WHISPER_RATE);
  const audio = await ctx.decodeAudioData(bytes);
  const samples = toMono16k(Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i)), audio.sampleRate);
  if (!samples.length) throw new Error("Empty recording");
  const stamp = new Date(at).toTimeString().slice(0, 8).replaceAll(":", "-");
  const file = new File([new Uint8Array(encodeWav(samples))], "Idea " + stamp + ".wav", { type: "audio/wav" });
  return { file, duration: samples.length / WHISPER_RATE };
}

async function deliver(client: StoreClient, entry: Entry) {
  const { id, at } = entry;
  const input = "bytes" in entry ? await wav(entry.bytes, at) : { text: entry.text };
  const receipt = await saveCapture(client, { id, source: "inbox", at, ...input });
  if (!receipt) throw new Error("Missing receipt");
  await transaction(table => table.delete(id));
  try {
    const key = draftKey(entry.node);
    if (JSON.parse(localStorage.getItem(key) ?? "null")?.id === id) localStorage.removeItem(key);
  } catch { /* The stable ID still protects a replay if storage is unavailable. */ }
}

/** `kept` läuft, sobald das Original im Ausgang liegt: ab da stellt es der nächste Start von selbst zu. */
export async function submitIdea(client: StoreClient, entry: Entry, kept?: () => void) {
  await transaction(table => table.put(entry));
  kept?.();
  await deliver(client, entry);
}

export async function recoverIdeas(client: StoreClient, node: string) {
  const entries: Entry[] = await transaction(table => table.getAll());
  for (const entry of entries) {
    if (entry.node !== node) continue;
    try {
      await deliver(client, entry);
    } catch { /* Retain for next launch. One unreadable recording must not block another. */ }
  }
}
