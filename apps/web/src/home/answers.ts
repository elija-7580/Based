// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was man mit der Antwort des Hauptagenten tun kann, für Home und das Blatt „Ask Based“ am Telefon dasselbe.
import { chatController, openChatPanel } from "../chat/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { dismissedCards } from "./hooks.js";

export interface AnsweredCard { id: string; input: string; answer?: string | undefined }

/** Die Antwort als neue Seite ablegen; gibt deren Kennung zurück. */
export async function saveAnswer(client: StoreClient, card: AnsweredCard): Promise<string | undefined> {
  if (!card.answer) return undefined;
  const res = await client.chatTool("create_page", { title: card.input.slice(0, 120), markdown: card.answer });
  const id = /\(id: ([^)]+)\)/.exec(res.text)?.[1];
  if (res.isError || !id) throw new Error(res.text);
  dismissedCards.add(card.id);
  return id;
}

/** Frage und Antwort in einen neuen Chat übernehmen und ihn öffnen, außer man ist inzwischen woanders (`still`). */
export async function continueAnswer(client: StoreClient, card: AnsweredCard, still: () => boolean = () => true): Promise<void> {
  const chat = await client.chatCreate(card.input.slice(0, 80));
  const at = Date.now();
  await client.chatSave(chat.id, 0, [
    { type: "userMessage", text: card.input, at },
    ...(card.answer !== undefined ? [{ type: "text" as const, text: card.answer }, { type: "result" as const, text: card.answer, isError: false }] : []),
  ]);
  dismissedCards.add(card.id);
  if (!still()) return;
  await chatController(client).open(chat.id);
  openChatPanel();
}
