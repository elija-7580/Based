// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { foldTranscript, type ChatInfo, type StoredChatEvent } from "@based/brain";

export interface ChatHit { id: string; title: string; message?: string; snippet?: string }

/** Run inside the store worker. Only visible conversation text leaves the worker. */
export function searchChats(chats: readonly ChatInfo[], load: (id: string) => readonly StoredChatEvent[], query: string, titlesOnly = false, limit = Infinity) {
  const q = query.trim();
  const hits: ChatHit[] = [];
  if (!q) return hits;
  const pattern = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  for (const { id, title } of chats) {
    if (pattern.test(title)) hits.push({ id, title });
    if (hits.length >= limit) break;
    if (titlesOnly) continue;
    for (const item of foldTranscript(load(id)).items) {
      const text = item.kind === "user" ? item.text : item.turn.text;
      const at = text.search(pattern);
      if (at < 0) continue;
      const start = Math.max(0, at - 40), end = at + q.length + 60;
      const snippet = (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
      hits.push({ id, title, message: item.id, snippet });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}
