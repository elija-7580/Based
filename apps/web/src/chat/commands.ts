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
  /** Ein Skill als Vorlage: „/name“ legt ihn auf die nächste Nachricht (kein Befehl). */
  skill?: { id: string; name: string; description: string };
}

/** Was im Chat per „/“ geht. Reihenfolge = Reihenfolge im Menü. */
export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: "new", description: "Start a new chat" },
  { name: "artifact", description: "Create an HTML app, SVG or Markdown document", hint: "description" },
  { name: "research", description: "Deep research on the web: plan, search, read sources, write a cited report", hint: "question" },
  { name: "schedule", description: "Review a one-time or recurring agent task", hint: "task" },
  { name: "remember", description: "Save a memory Based uses in every chat", hint: "fact" },
  { name: "memories", description: "Open your saved memories" },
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

/** Diese brauchen ein Modell; alle anderen gehen auch ohne. */
const MODEL_COMMANDS = new Set(["artifact", "research", "retry", "shorter", "simpler", "compact"]);

export function worksWithoutModel(text: string): boolean {
  const cmd = parseChatCommand(text);
  return !!cmd && !MODEL_COMMANDS.has(cmd.name);
}

/** „/abc“ ohne Leerzeichen (Menü offen): Suchtext; sonst `undefined`. */
export function slashQuery(text: string): string | undefined {
  const m = /^\/(\S*)$/.exec(text);
  return m ? m[1]! : undefined;
}

/** Skills als Einträge im Slash-Menü (nach den Befehlen); Name ohne Leerzeichen, damit „/name“ trifft. */
export function skillCommands(skills: readonly { id: string; name: string; description: string; enabled?: boolean }[]): ChatCommand[] {
  return skills
    .filter((k) => k.enabled !== false)
    .map((k) => ({ name: k.name.trim().toLowerCase().replace(/\s+/g, "-"), description: k.description || "Skill", skill: { id: k.id, name: k.name, description: k.description } }))
    .filter((c) => c.name && !CHAT_COMMANDS.some((x) => x.name === c.name));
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
  const m = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return undefined;
  const name = m[1]!.toLowerCase();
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

/**
 * „Save as skill…“: aus einem Austausch eine wiederverwendbare Anleitung machen (nach Odysseus'
 * services/memory/skill_extractor.py, AGPL-3.0-or-later – sinngemäß). Der Mensch prüft und ändert den Entwurf vor dem Speichern.
 */
export const SKILL_DRAFT_SYSTEM = `You turn one exchange from a chat with Based (an AI assistant in a notes and management app) into a reusable skill: instructions Based follows the next time the person asks for this kind of thing.

Generalize: keep the method, format, tone and checks that made the answer good; drop details that only fit this one case. Write the instructions as short Markdown steps addressed to Based. Answer in the language of the person's message.

Reply with JSON only: {"name": "2 to 4 words", "description": "one sentence: when to use this skill", "instructions": "Markdown"}`;

export function skillDraftPrompt(user: string, answer: string): string {
  return `Person:\n${user.slice(0, 6_000)}\n\nBased:\n${answer.slice(0, 12_000)}`;
}

export interface SkillDraft { name: string; description: string; body: string }

/** Entwurf aus der Modellantwort; ohne JSON: der ganze Text als Anleitung. */
export function parseSkillDraft(text: string, fallbackName: string): SkillDraft {
  // Ein Zaun um das Ganze liegt außerhalb der Klammern; Zäune in der Anleitung gehören zu ihr.
  const t = text;
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  let j: { name?: unknown; description?: unknown; instructions?: unknown } | undefined;
  if (a >= 0 && b > a) {
    try { j = JSON.parse(t.slice(a, b + 1)) as typeof j; } catch { j = undefined; }
  }
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const name = str(j?.name).slice(0, 60) || fallbackName.trim().split(/\s+/).slice(0, 4).join(" ") || "New skill";
  return { name, description: str(j?.description).slice(0, 300), body: str(j?.instructions) || (j ? "" : text.trim()) };
}

/** /remember: Titel einer Memory aus ihrem Text (erste Wörter). */
export function memoryTitle(text: string): string {
  const words = text.trim().replace(/\s+/g, " ").split(" ");
  const head = words.slice(0, 6).join(" ").replace(/[.,;:!?]+$/, "");
  return words.length > 6 ? `${head}…` : head;
}
