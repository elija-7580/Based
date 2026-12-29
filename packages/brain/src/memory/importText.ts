// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
// Memories aus einem anderen Assistenten übernehmen: Based gibt eine Frage mit, der Nutzer stellt sie dort und fügt die
// Antwort hier ein. Gelesen wird sie ohne Modell. Verlangt ist JSON; kommt stattdessen eine Liste (so geben ChatGPT und
// Claude ihre Memories auch von sich aus heraus), wird jede Zeile eine Tatsache. Gespeichert wird hier nichts.
import { looksSensitive, MEMORY_KINDS, normalizedWords, type MemoryKind } from "./suggestions.js";

export interface ImportedFact { fact: string; kind: MemoryKind; sensitive: boolean }
export interface MemoryImport { /** Wie sich der Assistent nennt („ChatGPT“). */ from?: string; facts: ImportedFact[]; /** So viele weitere hat die Antwort (`MEMORY_IMPORT_MAX`). */ left?: number; /** Abgebrochen oder fehlerhaft: Gelesen sind nur die ganzen Einträge. */ incomplete?: true }

/** Mehr prüft niemand auf einmal von Hand; `left` nennt den Rest, er folgt nach dem Speichern. */
export const MEMORY_IMPORT_MAX = 200;
const FACT_CHARS = 1000;

export const MEMORY_IMPORT_QUESTION = `I am moving to a notes app called Based and want to take along what you know about me. List every lasting fact you have saved or learned about me: who I am, my work and projects, the people I work with, my preferences and routines, and how I like your answers.

Leave out one-off tasks and guesses. Never include passwords, keys or card numbers. Mark health, money, legal and similarly private facts with "sensitive": true. Write in the language we usually use, one fact per entry.

Answer with JSON only, in one code block:
{"from": "your name, for example ChatGPT", "memories": [{"type": "Profile|Preference|Work|People|Notes", "body": "one or two full sentences", "sensitive": false}]}`;

const SECRET = /passwor[dt]|passcode|api[ -]?key|secret key|private key|\bpin\b|\btan\b|\biban\b|credit card|kreditkarte|\bsk-[\w-]{12,}|\b(?:\d[ -]?){13,19}\b/i;
const kindOf = (v: unknown): MemoryKind => MEMORY_KINDS.find((k) => k.toLowerCase() === String(v ?? "").trim().toLowerCase()) ?? "Notes";

/** Überschriften einer freien Liste, auf Deutsch und Englisch. */
const HEADINGS: readonly [RegExp, MemoryKind][] = [
  [/prefer|instruction|style|routine|vorlieb|präferenz|anweisung|stil|gewohnheit/i, "Preference"],
  [/people|relationship|famil|team|contact|menschen|personen|beziehung|kontakt/i, "People"],
  [/career|work|project|job|business|goal|arbeit|beruf|projekt|firma|ziel/i, "Work"],
  [/identity|personal|profile|about|identität|persönlich|profil|über/i, "Profile"],
];

function fromJSON(text: string): MemoryImport | undefined {
  const start = text.search(/[{[]/), end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start < 0) return undefined;
  let v: unknown;
  try { v = JSON.parse(text.slice(start, end + 1)); } catch { return fromBrokenJSON(text); }
  const root = v as { from?: unknown; memories?: unknown } | null;
  const items = Array.isArray(v) ? v : Array.isArray(root?.memories) ? root.memories : undefined;
  if (!items) return undefined;
  const from = !Array.isArray(v) && typeof root?.from === "string" ? root.from.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return { ...(from ? { from } : {}), facts: factsOf(items as unknown[]) };
}

/** Lange Antworten brechen ab. Dann zählt jeder ganze Eintrag für sich, mit seinen Angaben; `undefined`: war nie unser JSON. */
function fromBrokenJSON(text: string): MemoryImport | undefined {
  if (!/["“”„](?:memories|body|sensitive)["“”]\s*:/.test(text)) return undefined;
  const items: unknown[] = [], open: number[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n") quoted = false; // in JSON steht nie ein Zeilenumbruch im Text: nach einem Fehler geht es hier weiter
    else if (quoted && c === "\\") i++;
    else if (c === '"') quoted = !quoted;
    else if (!quoted && c === "{") open.push(i);
    else if (!quoted && c === "}" && open.length) {
      const at = open.pop()!;
      if (i - at > 8 * FACT_CHARS) continue;
      try { items.push(JSON.parse(text.slice(at, i + 1))); } catch { /* dieser Eintrag ist kaputt */ }
    }
  }
  const from = /"from"\s*:\s*"([^"\\\n]{1,40})"/.exec(text)?.[1]!.replace(/\s+/g, " ").trim();
  return { ...(from ? { from } : {}), facts: factsOf(items), incomplete: true };
}

function factsOf(items: readonly unknown[]): ImportedFact[] {
  return items.flatMap((raw): ImportedFact[] => {
    if (typeof raw === "string") return [{ fact: raw, kind: "Notes", sensitive: false }];
    if (raw === null || typeof raw !== "object") return [];
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const body = [item.body, item.fact, item.text, item.content].find((x): x is string => typeof x === "string" && !!x.trim())?.trim() ?? "";
    // „Anna“ allein sagt nichts: eine sehr kurze Angabe nimmt ihren Titel mit.
    const fact = !body ? title : title && body.split(/\s+/).length < 4 ? `${title}: ${body}` : body;
    return [{ fact, kind: kindOf(item.type ?? item.kind), sensitive: item.sensitive === true }];
  });
}

function fromList(text: string): MemoryImport {
  let kind: MemoryKind = "Notes";
  const facts: ImportedFact[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(```|---+$|\*\*\*+$)/.test(l));
  const listed = lines.some((l) => /^([-*•]|\d+[.)])\s+\S|^\[[^\]]{4,24}\]/.test(l));
  for (const line of lines) {
    const item = /^([-*•]|\d+[.)])\s+\S|^\[[^\]]{4,24}\]/.test(line);
    const bare = line.replace(/^#+\s*|^([-*•]|\d+[.)])\s+/g, "").replace(/\*\*/g, "").trim();
    if (!item && (/^#/.test(line) || /^\*\*[^*]+\*\*:?$/.test(line) || /:$/.test(line))) {
      kind = HEADINGS.find(([re]) => re.test(bare))?.[1] ?? "Notes";
      continue;
    }
    // Neben einer Liste sind freie Sätze Begleittext („Here is what I know:“).
    if (listed && !item) continue;
    facts.push({ fact: bare.replace(/^\[[^\]]{4,24}\]\s*[-–:]?\s*/, ""), kind, sensitive: false });
  }
  return { facts };
}

/** Antwort des anderen Assistenten lesen. `known`: was schon in Based steht, kommt nicht noch einmal. */
export function parseMemoryImport(text: string, known: readonly { title: string; body: string }[] = []): MemoryImport {
  const read = fromJSON(text) ?? fromList(text);
  const seen = new Set(known.flatMap((m) => [m.title, ...m.body.split("\n")]).map(normalizedWords).filter(Boolean));
  const facts: ImportedFact[] = [];
  let left = 0;
  for (const f of read.facts) {
    const fact = f.fact.replace(/\s+/g, " ").trim().slice(0, FACT_CHARS), key = normalizedWords(fact);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (facts.length === MEMORY_IMPORT_MAX) left++;
    else facts.push({ fact, kind: f.kind, sensitive: f.sensitive || looksSensitive(fact) || SECRET.test(fact) });
  }
  return { ...(read.from ? { from: read.from } : {}), facts, ...(left ? { left } : {}), ...(read.incomplete ? { incomplete: true } : {}) };
}
