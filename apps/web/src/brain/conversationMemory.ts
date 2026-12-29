// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Gemerktes im Gespräch mit dem Hauptagenten: Die Antwort darauf steht in der Mitschrift derselben Nachricht, denn dort
// hat der AgentRunner es vermerkt, am Server oder in der App.
import { withChat, type StoredChatEvent } from "@based/brain";
import type { StoreClient } from "../worker/client.js";
import { BrainClient } from "./client.js";
import type { MemoryActions } from "./runtime.js";

export function conversationMemory(client: StoreClient, chatID: string, onSaved: (events: StoredChatEvent[]) => void): MemoryActions {
  const brain = new BrainClient(client);
  const note = async (e: StoredChatEvent) => {
    const { events } = await client.chatLoad(chatID);
    await client.chatSave(chatID, events.length, [e], undefined, events.length);
    onSaved([...events, e]);
  };
  // Schon gespeichert, nur der Vermerk fehlt noch: Ein neuer Versuch speichert nicht doppelt (wie BrainChat, E4-003).
  const saved = new Map<string, string>();
  return {
    memorySaved: ({ id }) => saved.has(id),
    async saveMemory({ id, suggestion: s }) {
      const memoryID = saved.get(id) ?? await brain.saveMemory({ title: s.title, kind: s.kind, body: withChat(s.body, "main"), updates: s.updates, replaces: s.replaces });
      saved.set(id, memoryID);
      await note({ type: "memoryDecision", id, decision: "saved", memoryID });
      saved.delete(id);
    },
    dismissMemory: ({ id }) => note({ type: "memoryDecision", id, decision: "dismissed" }),
    async undoMemory({ id, memoryID, replacedID }) {
      if (!memoryID) return;
      await brain.undoOwn(memoryID, replacedID);
      await note({ type: "memoryDecision", id, decision: "undone" });
    },
  };
}
