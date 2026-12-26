// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import type { QuickCapture } from "@based/brain";
import { meetingHost } from "../editorSlot.js";
import type { StoreClient } from "../worker/client.js";

type CaptureInput = Omit<QuickCapture, "asset"> & { file?: File };

/** Keep the asset with its draft across retries when only the receipt is missing. */
export async function prepareCapture(client: StoreClient, input: CaptureInput): Promise<QuickCapture> {
  const { file, ...item } = input;
  if (file) {
    if (!file.size) throw new Error("The file is empty.");
    if (file.size > 64 * 1024 * 1024) throw new Error("Choose a file up to 64 MB.");
    // Eine kleine geteilte Textdatei wird selbst zur Notiz. Mit eigener Notiz dazu bleibt sie eine Datei, damit beides ankommt.
    if (item.source !== "inbox" && file.type === "text/plain" && file.size < 128 * 1024 && !item.text?.trim()) {
      const text = await file.text();
      if (text.trim()) return { ...item, text };
    }
    const asset = await client.assetPut(file.name, await file.arrayBuffer(), file.type || "application/octet-stream");
    return { ...item, asset };
  }
  return item;
}

/**
 * Jede gespeicherte Aufnahme bekommt ihren Text – gleich, woher sie kommt (Handy, Uhr, Teilen, Datei): sofort, wenn
 * ein Server transkribieren kann, sonst vorgemerkt für später. Erst danach heißt die Notiz nach dem Gesagten.
 * Scheitert das, bleibt die Quittung gültig: die Aufnahme ist gespeichert und abspielbar.
 */
export function transcribeCapture(page: string, item: Pick<QuickCapture, "asset" | "duration">) {
  if (!page || !item.asset?.mime?.startsWith("audio/") || !item.duration || item.duration <= 0) return;
  void meetingHost()?.finishVoiceNote(page, item.asset.id).catch(() => undefined);
}

export async function saveCapture(client: StoreClient, input: CaptureInput) {
  const item = await prepareCapture(client, input);
  const page = await client.agents<string>({ op: "saveCapture", item });
  transcribeCapture(page, item);
  return page;
}
