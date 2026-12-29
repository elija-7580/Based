// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isKnownChatEvent, type StoredChatEvent } from "@based/brain";

// A single reading, never transcript totals. Stop at the start of a new turn or
// at an incomplete snapshot rather than reviving an older model's numbers.
export function contextReading(events: readonly StoredChatEvent[], selected?: string) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (!isKnownChatEvent(e)) continue;
    if (e.type === "started" || e.type === "userMessage" || e.type === "compacted" || e.type === "failed") return;
    if (e.type !== "usage") continue;
    const c = e.context;
    if (!c || !Number.isSafeInteger(c.used) || !Number.isSafeInteger(c.size) || c.used < 0 || c.size <= 0) return;
    const estimate = c.source === "budget";
    if (estimate && selected && selected !== e.model) return;
    const part = Math.min(1, c.used / c.size);
    const percent = part === 1 ? 100 : Math.floor(100 * part);
    const label = (estimate ? "Estimated context" : "Context") + " · " + (part > 0 && percent === 0 ? "<1" : percent) + "% used";
    const number = (n: number) => n.toLocaleString("en-US");
    const source = estimate ? "Based estimate from the last model call" : "Last reported by the agent";
    const detail = [e.model, number(c.used) + " of " + number(c.size) + " tokens", source].filter(Boolean).join(" · ");
    return { part, label, detail };
  }
}
