// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Schreibstil (opt-in): die Memory „Writing style“ aus Schreibproben, und `personalContext`: was ein Schreib-Aufruf
// (Ask AI, ein Tastendruck im Text) über den Nutzer wissen soll. Aus normalen Seiten werden seit 28.12.2026 keine
// Memories mehr gelernt: Seiten sind Quellen und werden durchsucht, gemerkt wird, was der Nutzer sagt (decisions.ts).
// Früher Gelerntes (Zeile „Learned from: …“) bleibt, zählt aber weniger als seine eigenen Worte.
// Hier nur reine Logik (Prompts, Auswahl, Budget, Zustand); der Ablauf steht in apps/web/src/brain/learner.ts.
import type { MemoryRecord } from "./suggestions.js";
import { factText, normalizedWords } from "./suggestions.js";

/** Höchstens so viele Modellaufrufe je Stunde auf diesem Gerät (Kosten). */
export const LEARN_MAX_PER_HOUR = 12;
const HOUR = 3_600_000;

/** FNV-1a (32 Bit) – nur um zu erkennen, ob sich die Schreibproben seit dem letzten Lesen geändert haben. */
export function learnHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Zustand auf diesem Gerät (localStorage). Felder des früheren Lernens aus Seiten werden beim Lesen übergangen. */
export interface LearnState {
  v: 1;
  /** Zeitpunkte der letzten Modellaufrufe (fürs Stundenbudget). */
  runs: number[];
  style?: { hash: string; at: number };
}

export const emptyLearnState = (): LearnState => ({ v: 1, runs: [] });

export function parseLearnState(v: unknown): LearnState {
  if (v === null || typeof v !== "object") return emptyLearnState();
  const o = v as Partial<LearnState>;
  const style = o.style && typeof o.style.hash === "string" && typeof o.style.at === "number" ? { hash: o.style.hash, at: o.style.at } : undefined;
  return { v: 1, runs: Array.isArray(o.runs) ? o.runs.filter((n): n is number => typeof n === "number") : [], ...(style ? { style } : {}) };
}

export const learnBudgetLeft = (state: LearnState, now: number): number => LEARN_MAX_PER_HOUR - state.runs.filter((t) => now - t < HOUR).length;

/** So beginnt die Zeile, die eine gelernte Memory mit ihrer Seite verknüpft. */
export const LEARNED_PREFIX = "Learned from:";
export const isLearned = (body: string): boolean => body.split("\n").some((l) => l.trim().startsWith(LEARNED_PREFIX));

// MARK: Schreibstil

export const STYLE_TITLE = "Writing style";
/** Darunter lässt sich kein Stil ablesen. */
export const STYLE_MIN_CHARS = 1500;
export const STYLE_SAMPLE_CHARS = 6000;
export const STYLE_REFRESH_MS = 7 * 24 * HOUR;

export const STYLE_SYSTEM = `Below are samples of the user's own writing from their notes. Describe how this person writes so that another writer could imitate them: language(s), tone, sentence length, vocabulary, typical phrases, punctuation and formatting habits, how they open and close a text. Six short bullet points at most, as plain Markdown bullets, no preamble. Describe the style only – repeat no facts or names from the samples.`;

export const stylePrompt = (samples: string): string => `Writing samples:\n\n${samples.slice(0, STYLE_SAMPLE_CHARS)}`;

/** Stil (neu) ablesen: genug Text, seit dem letzten Mal geändert und eine Woche her (oder noch nie). */
export function styleDue(state: LearnState, samples: string, now: number): boolean {
  if (samples.trim().length < STYLE_MIN_CHARS || learnBudgetLeft(state, now) <= 0) return false;
  if (!state.style) return true;
  return now - state.style.at >= STYLE_REFRESH_MS && state.style.hash !== learnHash(samples);
}

export const markStyle = (state: LearnState, samples: string, now: number): LearnState =>
  ({ ...state, style: { hash: learnHash(samples), at: now }, runs: [...state.runs.filter((t) => now - t < HOUR), now] });

/** Antwort säubern: höchstens sechs Stichpunkte, nichts drumherum. */
export function parseStyle(answer: string): string {
  const lines = answer.split("\n").map((l) => l.trim()).filter((l) => /^[-*•]\s+\S/.test(l)).map((l) => "- " + l.replace(/^[-*•]\s+/, "").slice(0, 240));
  return lines.slice(0, 6).join("\n");
}

// MARK: Was ein Schreib-Aufruf über den Nutzer weiß

export const PERSONAL_CONTEXT_CHARS = 2400;
const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "der", "die", "das", "und", "ein", "eine", "mit", "für", "von", "ist", "auf", "den", "dem", "zu", "in", "to", "of", "a", "an", "is", "it"]);
const words = (s: string) => normalizedWords(s).split(" ").filter((w) => w.length > 2 && !STOP.has(w));

/** Memories nach gemeinsamen Wörtern mit der Anfrage (Titel zählt doppelt); ohne Treffer keine. */
export function relevantMemories(memories: readonly MemoryRecord[], query: string, limit = 5): MemoryRecord[] {
  const q = new Set(words(query));
  if (q.size === 0) return [];
  return memories
    .map((m) => {
      let score = 0;
      for (const w of new Set(words(m.title))) if (q.has(w)) score += 2;
      for (const w of new Set(words(m.body))) if (q.has(w)) score += 1;
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.m);
}

/**
 * Zusatz zum System-Prompt eines Schreib-Aufrufs: wer der Nutzer ist („About me“), wie er schreibt („Writing
 * style“) und was zur Anfrage passt. Leer, wenn es nichts gibt. `memories` sind die aktiven (nie „To review“).
 */
export function personalContext(input: { about: string; memories: readonly MemoryRecord[]; query: string; ranked?: readonly string[] }): string {
  const style = input.memories.find((m) => normalizedWords(m.title) === normalizedWords(STYLE_TITLE));
  const others = input.memories.filter((m) => m !== style);
  const profile = others.filter((m) => m.kind === "Profile").slice(0, 3);
  // Resolve IDs against live memories only. Keep lexical matches and profile slots.
  const byID = new Map(others.map(m => [m.id, m]));
  const semantic = input.ranked?.flatMap(id => byID.get(id) ?? []) ?? [];
  const picked = [...new Set([...relevantMemories(others, input.query), ...profile, ...semantic])].slice(0, 6);
  // „About me“ zählt nur, wenn unter den Überschriften der Vorlage etwas steht.
  const about = input.about.split("\n").some((l) => l.trim() && !l.trim().startsWith("#")) ? input.about.trim() : "";
  const parts: string[] = [];
  if (style && factText(style.body)) parts.push(`How the user writes – match this voice unless the instruction asks for another:\n${factText(style.body)}`);
  if (about) parts.push(`About the user:\n${about.slice(0, 800)}`);
  if (picked.length) parts.push(`What you know about the user (use only where it helps, never mention that you were given it):\n${picked.map((m) => `- ${m.title}: ${factText(m.body).replace(/\s+/g, " ").slice(0, 300)}`).join("\n")}`);
  return parts.join("\n\n").slice(0, PERSONAL_CONTEXT_CHARS);
}
