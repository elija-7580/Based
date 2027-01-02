// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { useEffect, useState } from "react";
import type { Conversation, ConversationAdapter, Who } from "../customers/conversations.js";
import { byline, hasGap, label, type Message } from "./model.js";
import { snapshot, useBeeper } from "./session.js";

export interface PrivateConversation extends Conversation { source: Message }

// Keep this adapter out of shared caches and last-contact computations. The timeline
// subscribes separately so a sync or permission change invalidates even a pending load.
export const messengerAdapter = {
  channel: "Beeper",
  label: "Beeper",
  async load(who: Who, gap?: () => void): Promise<PrivateConversation[]> {
    const emails = new Set(who.emails.map(e => e.toLowerCase().trim()).filter(Boolean));
    const items: PrivateConversation[] = [];
    for (const t of snapshot()?.threads ?? []) {
      if (!t.chat.network) continue;
      for (const m of t.messages) {
        const note = t.notes?.get(m.id);
        if (!m.isSender && note?.confirmed && note.email && emails.has(note.email)) {
          if (hasGap(t)) gap?.();
          items.push({ channel: "Beeper", atMs: Date.parse(m.timestamp), title: label(t.chat),
            detail: byline(m) + " · " + (m.text ?? "No text"), source: m });
        }
      }
    }
    return items.sort((a, b) => b.atMs - a.atMs);
  },
} satisfies ConversationAdapter;

export function usePrivateConversations(emails: readonly string[]) {
  const threads = useBeeper()?.threads;
  const key = JSON.stringify(emails);
  const [result, setResult] = useState<{ key: string; threads: typeof threads; items: PrivateConversation[] }>();
  useEffect(() => {
    if (!threads?.length) { setResult(undefined); return; }
    let live = true;
    void messengerAdapter.load({ emails: JSON.parse(key), names: [] }).then(items => {
      if (live) setResult({ key, threads, items });
    });
    return () => { live = false; };
  }, [threads, key]);
  return result?.key === key && result.threads === threads ? result.items : undefined;
}
