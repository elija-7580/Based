// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { isKnownChatEvent, type StoredChatEvent } from "@based/brain";

// A single reading, never transcript totals. Stop at the start of a new turn or
// at an incomplete snapshot rather than reviving an older model's numbers.
export function contextReading(events: readonly StoredChatEvent[], selected?: string, recorded?: string) {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (!isKnownChatEvent(e)) continue;
    if (e.type === "started" || e.type === "userMessage" || e.type === "compacted" || e.type === "failed") return;
    if (e.type !== "usage") continue;
    const c = e.context;
    if (!c || !Number.isSafeInteger(c.used) || !Number.isSafeInteger(c.size) || c.used < 0 || c.size <= 0) return;
    const estimate = c.source === "budget";
    // ACP sometimes reports a display name instead of a provider/model ref.
    // Only the run's actual selection can disambiguate that name across model switches.
    if (selected && selected !== (estimate ? e.model : recorded ?? e.model)) return;
    const part = Math.min(1, c.used / c.size);
    const percent = part === 1 ? 100 : Math.floor(100 * part);
    const label = (estimate ? "Estimated context" : "Context") + " · " + (part > 0 && percent === 0 ? "<1" : percent) + "% used";
    const number = (n: number) => n.toLocaleString("en-US");
    const source = estimate ? "Based estimate from the last model call" : "Last reported by the agent";
    const detail = [e.model, number(c.used) + " of " + number(c.size) + " tokens", source].filter(Boolean).join(" · ");
    return { part, label, detail };
  }
}

/** Context readings are snapshots. Keep the current measurement series only.
 * Activity counts describe the transcript, never a guess at tokens per tool. */
export function contextHistory(events: readonly StoredChatEvent[]) {
  const values: number[] = [];
  let model: string | undefined, size = 0, source = "";
  let messages = 0, tools = 0, pictures = 0, summarized = 0;
  let input = 0, output = 0;
  for (const e of events) {
    if (!isKnownChatEvent(e)) continue;
    if (e.type === "compacted") {
      values.length = 0;
      messages = tools = pictures = 0;
      summarized = e.turns;
    } else if (e.type === "userMessage" && !e.agentPrompt) {
      messages++;
      if (typeof e.pictureCount === "number" && Number.isSafeInteger(e.pictureCount) && e.pictureCount > 0) pictures += e.pictureCount;
    } else if (e.type === "toolResult") tools++;
    else if (e.type === "usage") {
      const c = e.context;
      if (!c || !Number.isSafeInteger(c.used) || c.used < 0 || !Number.isSafeInteger(c.size) || c.size <= 0) {
        values.length = 0;
        continue;
      }
      if (e.model !== model || size !== c.size || source !== c.source) values.length = 0;
      model = e.model;
      size = c.size;
      source = c.source;
      values.push(c.used);
      input = e.inputTokens;
      output = e.outputTokens;
    }
  }
  const last = values.at(-1) ?? 0;
  return { values: values.slice(-12), size, remaining: Math.max(0, size - last), messages, tools, pictures, summarized,
    call: source === "budget" ? { input, output } : undefined };
}
