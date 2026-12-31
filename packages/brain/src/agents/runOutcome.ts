// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Was ein Lauf hinterlässt (Elijá, 26.12.2026: „wo ist hier das Briefing selber?“): die Seiten, die er geschrieben hat,
// und ob sein letzter Satz ein Ergebnis ist oder nur ankündigt, was er als Nächstes täte.
import type { JSONValue } from "@based/core";
import type { StoredChatEvent } from "../events.js";
import { toolOf } from "../tools/toolNames.js";

export interface RunPage {
  pageID: string;
  label: string;
  /** `create_page`: die Seite selbst ist das Ergebnis. Sonst eine Zeile oder eine ergänzte Seite. */
  created?: true;
  /** Anfang des geschriebenen Textes (Markdown); im Verlauf steht er bei Abo-Agenten gekürzt. */
  text?: string;
}

const ID = "([0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12})";
const CREATED = new RegExp(`^(?:Created page|Added row) “(.*?)” \\(id: ${ID}\\)`);
const ONLY_ID = new RegExp(`^${ID}$`);

/**
 * Seiten und Zeilen, die der Lauf angelegt oder ergänzt hat, in der Reihenfolge des Schreibens, jede einmal; nur
 * gelungene Aufrufe. Werkzeuge heißen je Agent anders (`create_page`, `mcp__based__create_page`, `based: create_page`).
 */
export function runPages(events: readonly StoredChatEvent[]): RunPage[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  const out = new Map<string, RunPage>();
  for (const e of events) {
    if (e.type === "toolUse" && typeof e.id === "string" && typeof e.name === "string") calls.set(e.id, { name: e.name, input: e.input });
    if (e.type !== "toolResult" || e.isError === true || typeof e.id !== "string") continue;
    const call = calls.get(e.id);
    if (!call) continue;
    const { tool, args } = toolOf(call.name, call.input as JSONValue);
    const made = typeof e.output === "string" ? CREATED.exec(e.output.trimStart()) : null;
    const text = typeof args?.markdown === "string" && args.markdown.trim() ? { text: args.markdown } : {};
    if (made && (tool === "create_page" || tool === "add_row")) {
      out.set(made[2]!, { pageID: made[2]!, label: made[1] || "Untitled", ...(tool === "create_page" ? { created: true as const } : {}), ...text });
    } else if (tool === "append_markdown" && typeof args?.id === "string" && ONLY_ID.test(args.id)) {
      const known = out.get(args.id);
      if (!known) out.set(args.id, { pageID: args.id, label: "", ...text });
      else if (!known.text) Object.assign(known, text);
    }
  }
  return [...out.values()];
}

const ANNOUNCES = [
  /\b(?:and|then|next,?) (?:I(?:['’]m| am)|I(?:['’]ll| will)) (?:now \w+|going to|about to|\w+ing)\b/i,
  /\bI(?:['’]m| am) (?:now \w+ing|going to|about to)\b/i,
  /\bnow (?:I(?:['’]m| am|['’]ll| will)\b|(?:writing|creating|reading|checking|summari[sz]ing|preparing|collecting|looking)\b)/i,
  /\bI(?:['’]ll| will) (?:now|next|start|begin)\b/i,
  /^(?:next,? )?(?:I(?:['’]ll| will)|let me(?! know)) (?:check|read|look|write|create|summari[sz]e|prepare|collect|fetch|go through)\b/i,
  /\bich (?:\w+ )?(?:jetzt|nun|als Nächstes)\b|\b(?:jetzt|nun|als Nächstes) \w+ ich\b/i,
];

/**
 * Endet der Text mit einer Ankündigung („… and I'm now summarizing it for you.“) statt mit einem Ergebnis? Nur kurze
 * Texte aus einem Absatz: eine lange Antwort mit Liste ist ein Ergebnis, auch wenn ihr letzter Satz nach vorn schaut.
 */
export function onlyAnnounces(answer: string): boolean {
  const text = answer.trim();
  if (!text || text.length > 400 || /\n\s*\n|^\s*(?:[-*#|]|\d+\.)\s/m.test(text)) return false;
  const last = text.split(/(?<=[.!?…:])\s+/).at(-1)!;
  return ANNOUNCES.some((r) => r.test(last));
}

/** Kein Ergebnis zum Lesen: gar kein Text oder nur eine Ankündigung. */
export const lacksResult = (answer: string): boolean => !answer.trim() || onlyAnnounces(answer);

export const FINISH_PROMPT = "Your last message was not a result: it was empty or only said what you were about to do. Finish what is still missing without repeating completed actions. Then answer with the complete result itself, not with an announcement. If everything is done, give the result now.";
export const NO_RESULT = "The agent stopped before it gave a result. Open the transcript to see what it did, then try again.";
export const INCOMPLETE_ANSWER = "The answer was cut short. The transcript contains the partial result.";
