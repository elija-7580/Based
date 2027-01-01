// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
/** Ausgabe von `claude -p --output-format stream-json` auf das Nötige verkürzen. */
export function parseTranscript(text) {
  const calls = [], byId = new Map();
  let answer = "", usage = null;
  for (const line of text.split("\n")) {
    if (!line.startsWith("{")) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event.type === "result") {
      answer = event.result ?? "";
      usage = { turns: event.num_turns, usd: event.total_cost_usd, seconds: Math.round((event.duration_ms ?? 0) / 1000), error: event.is_error ? event.subtype : undefined };
    }
    for (const part of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (part.type === "tool_use") {
        const call = { tool: part.name, input: part.input, output: "", isError: false };
        calls.push(call);
        byId.set(part.id, call);
      } else if (part.type === "tool_result" && byId.has(part.tool_use_id)) {
        const call = byId.get(part.tool_use_id);
        call.output = typeof part.content === "string" ? part.content : (part.content ?? []).map((c) => c.text ?? "").join("\n");
        call.isError = part.is_error === true;
      }
    }
  }
  return { calls, answer, usage };
}

/** Alle Shell-Befehle eines Laufs. */
export const shell = (run) => run.calls.filter((call) => call.tool === "Bash").map((call) => ({ ...call, command: call.input.command ?? "" }));
