// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
import { attachedDocuments } from "./AttachedDocuments.js";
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
  const turns: { message: number; used: number }[] = [];
  let at: number | undefined;
  const sources = new Set<string>();
  let ordinal = 0;
  let model: string | undefined, size = 0, source = "";
  let documents = 0, messages = 0, tools = 0, pictures = 0, summarized = 0;
  // Measure only visible transcript text. No prompt, reasoning, tool arguments or file names.
  const lengths = { Messages: 0, Documents: 0, "Tool results": 0 };
  let input = 0, output = 0;
  let cacheRead: number | undefined, cacheWrite: number | undefined;
  const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  for (const e of events) {
    if (!isKnownChatEvent(e)) continue;
    if (e.type === "compacted") {
      values.length = turns.length = 0;
      documents = messages = tools = pictures = 0;
      lengths.Messages = lengths.Documents = lengths["Tool results"] = 0;
      sources.clear();
      summarized = e.turns;
    } else if (e.type === "userMessage" && !e.agentPrompt) {
      const key = e.about?.key;
      if (key && /^(page|project):[a-zA-Z0-9_-]{1,128}$/.test(key)) {
        sources.delete(key);
        sources.add(key);
      }
      const attached = attachedDocuments(e.text);
      documents += attached?.files.length ?? 0;
      lengths.Messages += (attached?.caption ?? e.text).length;
      for (const file of attached?.files ?? []) lengths.Documents += file.text.length;
      ordinal++;
      messages++;
      if (typeof e.pictureCount === "number" && Number.isSafeInteger(e.pictureCount) && e.pictureCount > 0) pictures += e.pictureCount;
    } else if (e.type === "toolResult") {
      tools++;
      lengths["Tool results"] += e.output.length;
    } else if (e.type === "text") lengths.Messages += e.text.length;
    else if (e.type === "usage") {
      const c = e.context;
      if (!c || !Number.isSafeInteger(c.used) || c.used < 0 || !Number.isSafeInteger(c.size) || c.size <= 0) {
        values.length = turns.length = 0;
        continue;
      }
      if (e.model !== model || size !== c.size || source !== c.source) values.length = turns.length = 0;
      model = e.model;
      size = c.size;
      source = c.source;
      values.push(c.used);
      at = typeof e.at === "number" && Number.isSafeInteger(e.at) && e.at > 0 && e.at <= 8.64e15 ? e.at : undefined;
      // Several calls within one turn are snapshots, not separate messages.
      if (messages && turns.at(-1)?.message === ordinal) turns.pop();
      if (messages) turns.push({ message: ordinal, used: c.used });
      cacheRead = count(e.cacheReadTokens);
      cacheWrite = count(e.cacheWriteTokens);
      input = e.inputTokens;
      output = e.outputTokens;
    }
  }
  const last = values.at(-1) ?? 0;
  const changes = turns.slice(-6).flatMap((turn, i, series) => {
    const previous = series[i - 1];
    return previous && previous.message + 1 === turn.message
      ? [{ message: turn.message, delta: turn.used - previous.used }] : [];
  });
  const total = Object.values(lengths).reduce((a, b) => a + b, 0);
  const breakdown = Object.entries(lengths).flatMap(([label, length]) =>
    length ? [{ label, length, part: length / total }] : []);
  return { breakdown, documents, cacheRead: values.length ? cacheRead : undefined, cacheWrite: values.length ? cacheWrite : undefined, sources: [...sources].slice(-3), changes, at: values.length ? at : undefined, values: values.slice(-12), size, remaining: Math.max(0, size - last), messages, tools, pictures, summarized,
    call: values.length && source === "budget" && count(input) !== undefined && count(output) !== undefined ? { input, output } : undefined };
}
