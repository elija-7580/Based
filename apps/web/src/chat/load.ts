// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// BSD-595: Der Chat-Code (ChatController, Anbieter, Agent Brain, MCP) ist ein eigener Chunk. Er wird erst geladen,
// wenn AI an ist – auf der Beta (AI ausgeblendet) nie. Editor und Datenbank fragen ihn über diese Datei an.
import type { StoreClient } from "../worker/client.js";
import type { ChatController } from "./controller.js";

type ChatRuntime = typeof import("./runtime.js");

let pending: Promise<ChatRuntime> | undefined;
let loaded: ChatRuntime | undefined;

let failedAt = -Infinity;
const RETRY_MS = 5000;

/** Chat-Code laden (einmal); danach liefert `loadedChatController` ihn sofort. Scheitert es, lädt der nächste Aufruf neu (Astra, E4-006). */
export function loadChatRuntime(): Promise<ChatRuntime> {
  return (pending ??= import("./runtime.js").then((m) => (loaded = m), () => {
    pending = undefined;
    failedAt = Date.now();
    // Safari merkt sich einen gescheiterten Teil bis zum Neuladen.
    throw new Error("Based could not load the AI part. Check your connection and try again. If it keeps failing, reload Based.");
  }));
}

/** Only consult an already loaded runtime. Opening settings must never start AI. */
export const needsModelSetup = () => loaded?.needsModelSetup() ?? false;

/** Der ChatController, sobald geladen; sonst `undefined` (und das Laden beginnt). */
export function loadedChatController(client: StoreClient): ChatController | undefined {
  if (loaded) return loaded.chatController(client);
  // Wird beim Zeichnen gefragt: nach einem Fehler nicht bei jedem Bild neu versuchen.
  if (Date.now() - failedAt > RETRY_MS) loadChatRuntime().catch(() => undefined);
  return undefined;
}

/** Ein Schreib-Turn ohne Werkzeuge (Ask AI im Editor, Autofill in Datenbanken) über den geladenen Chat. */
export async function chatWrite(client: StoreClient, system: string, prompt: string, signal: AbortSignal, onText?: (soFar: string) => void): Promise<string> {
  return (await loadChatRuntime()).chatController(client).write(system, prompt, signal, { onText });
}

/** Kann der Chat gerade schreiben (Modell eingerichtet)? Vor dem Laden: nein. */
export const chatCanWrite = (client: StoreClient): boolean => loadedChatController(client)?.canWrite() ?? false;
