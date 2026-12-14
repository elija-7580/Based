// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Gesprächsführung im Chat nach Vorbild Odysseus (github.com/odysseus-dev/odysseus, AGPL-3.0-or-later;
// static/js/slashCommands.js, chatRenderer.js): Slash-Befehle im Eingabefeld und Export als Markdown. Nachgebaut,
// nicht kopiert; ohne DOM, damit es in Vitest läuft.
import { foldTranscript, type StoredChatEvent } from "@based/brain";

export interface ChatCommand {
  name: string;
  description: string;
  /** Argument, das hinter dem Namen erwartet wird (nur Anzeige). */
  hint?: string;
}

/** Was im Chat per „/“ geht. Reihenfolge = Reihenfolge im Menü. */
export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: "new", description: "Start a new chat" },
  { name: "retry", description: "Write the last answer again" },
  { name: "shorter", description: "Rewrite the last answer shorter" },
  { name: "simpler", description: "Explain the last answer in simpler words" },
  { name: "edit", description: "Edit your last message" },
  { name: "compact", description: "Summarize earlier messages so long chats stay fast" },
  { name: "fork", description: "Continue this chat in a copy" },
  { name: "rename", description: "Rename this chat", hint: "name" },
  { name: "pin", description: "Pin or unpin this chat" },
  { name: "export", description: "Download this chat as Markdown" },
  { name: "model", description: "Switch the model: auto, fast, deep or a model name", hint: "model" },
  { name: "chats", description: "Show all chats" },
];

/** „/abc“ ohne Leerzeichen (Menü offen): Suchtext; sonst `undefined`. */
export function slashQuery(text: string): string | undefined {
  const m = /^\/(\S*)$/.exec(text);
  return m ? m[1]! : undefined;
}

/** Befehle, deren Name mit der Eingabe beginnt, dann die, die sie im Namen oder in der Beschreibung enthalten. */
export function filterChatCommands(query: string, commands: readonly ChatCommand[] = CHAT_COMMANDS): ChatCommand[] {
  const q = query.toLowerCase();
  const starts = commands.filter((c) => c.name.startsWith(q));
  const rest = commands.filter((c) => !starts.includes(c) && (c.name.includes(q) || c.description.toLowerCase().includes(q)));
  return [...starts, ...rest];
}

/** Ein bekannter Befehl mit Argument, oder `undefined` (dann geht der Text als Nachricht raus). */
export function parseChatCommand(text: string): { name: string; arg: string } | undefined {
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return undefined;
  const name = m[1]!;
  if (!CHAT_COMMANDS.some((c) => c.name === name)) return undefined;
  return { name, arg: (m[2] ?? "").trim() };
}

/** Dateiname für den Export: Titel ohne Zeichen, die Dateisysteme stören. */
export function exportFileName(title: string): string {
  const base = title.replace(/[\\/:*?"<>|\n\r\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${base || "Chat"}.md`;
}

/** Ein Chat als Markdown: Titel, dann je Nachricht eine Überschrift. Werkzeuge als Liste, Denken weggelassen. */
export function chatToMarkdown(title: string, events: readonly StoredChatEvent[]): string {
  const t = foldTranscript(events);
  const out: string[] = [`# ${title || "Chat"}`, ""];
  for (const item of t.items) {
    if (item.kind === "user") {
      out.push("## You", "", item.text, "");
      continue;
    }
    const turn = item.turn;
    if (turn.compacted) {
      out.push(`> Earlier messages summarized (${turn.compacted.turns}).`, "");
      continue;
    }
    const tools = turn.parts.filter((p) => p.kind === "tool");
    out.push(turn.model ? `## Based (${turn.model})` : "## Based", "");
    if (tools.length > 0) {
      for (const p of tools) out.push(`- ${p.toolName}${p.detail ? `: ${p.detail}` : ""}${p.status === "failed" ? " (failed)" : ""}`);
      out.push("");
    }
    const text = turn.text.trim();
    if (text) out.push(text, "");
    if (turn.error && !turn.stopped) out.push(`> Failed: ${turn.error}`, "");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/** Text zum Vorlesen: Markdown-Zeichen und Links weg, Inhalt bleibt. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " (code) ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`#>|~]+/g, "")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
