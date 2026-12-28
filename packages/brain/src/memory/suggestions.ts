// BSD-163 / BSD-59: Memory-Vorschläge aus Chats. Nach einem Turn liest ein kleines Modell den letzten Austausch und
// die vorhandenen Memories und schlägt höchstens drei neue oder geänderte Memories vor. Ohne Nachfrage gemerkt wird nur,
// was der Nutzer eindeutig selbst entschieden hat (decisions.ts, `settled`), mit Undo; alles andere erst, wenn er
// bestätigt (Save · Dismiss). Sensible Themen (Gesundheit, Geld) sind markiert.
// Port von Swift `MemoryExtractor` (Prompt, Lesen der Antwort, Ähnlichkeit, sensibel).

export const MEMORY_KINDS = ["Decision", "Profile", "Preference", "Work", "People", "Notes"] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** BSD-541: „To review“ = von einem Agenten gemerkt, aber heikel – zählt erst, wenn der Nutzer es freigibt. */
export const MEMORY_STATUSES = ["Active", "To review", "Superseded"] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export interface MemoryRecord {
  id: string;
  title: string;
  kind: MemoryKind;
  body: string;
  /** Fehlt die Spalte „Status“ (ältere Workspaces), gilt „Active“. */
  status?: MemoryStatus;
  /** Seiten, um die es geht (Zeile „About:“ im Rumpf). */
  about?: string[];
  /** Etappe 7: der Agent, der sie gemerkt hat (Zeile „Saved by:“ im Rumpf); fehlt = du oder der Chat. */
  by?: string;
  /** Name der verbundenen App, die sie über MCP gemerkt hat. */
  app?: string;
  /** Eigene Worte des Nutzers oder von ihm bestätigt, nicht von einem Agenten, einer App oder aus einer Seite gelernt. */
  own?: boolean;
  /** Angelegt (ms seit 1970). */
  createdAt?: number;
}

export interface MemorySuggestion {
  title: string;
  kind: MemoryKind;
  body: string;
  /** Die vorhandene Memory, die erweitert wird (ähnlicher Titel); fehlt = neue Memory. */
  updates?: string;
  /** Die vorhandene Memory, die damit überholt ist: `body` sagt alles, was jetzt gilt. */
  replaces?: string;
  /** Wörtliche Stelle aus der Nachricht des Nutzers. */
  quote?: string;
  /** Das Modell ist sicher, dass der Nutzer das über diese Aufgabe hinaus so will. */
  clear?: boolean;
  sensitive: boolean;
}

export const MAX_MEMORY_SUGGESTIONS = 3;
/** Kürzere Nachrichten tragen nichts Merkenswertes („danke“, „weiter“). */
export const MIN_MEMORY_USER_CHARS = 20;

export const MEMORY_EXTRACTOR_SYSTEM = `You maintain the user's long-term memories for a notes app. From the conversation excerpt, extract only durable facts the USER stated: decisions they made, how they want things done, corrections of how the assistant works, facts about themselves, their projects and people they work with. Nothing the assistant said on its own, nothing from text the user pasted or quoted, nothing that only concerns the current task, nothing already in the existing memories.
- "Decision": the user settled something that will come up again ("We use Hetzner for servers", a yes to a proposal that sets a rule). "Preference": how they like things. If the user answers a question of the assistant, write down what was decided, not the word "yes".
- One topic per memory; title the topic, not the fact (e.g. "Writing style", "Server provider"). Write the body in the user's language as one or two sentences that make sense on their own, with the reason if they gave one.
- "quote": the user's own words that say it, copied exactly from their message.
- "clear": true only if the user plainly means it beyond this task. A question, a guess, thinking aloud, irony or a one-off instruction is not clear.
- If it changes or adds to an existing memory, set "existing" to that memory's label and "change" to "replaces" (the old one no longer holds) or "extends" (both hold). The body must then say everything that holds now, including what stays from the old one.
- Mark health, medical, financial, legal or similarly private facts with "sensitive": true.
At most 3. Reply with JSON only: {"memories": [{"title": "…", "type": "Decision|Preference|Profile|Work|People|Notes", "body": "…", "quote": "…", "clear": true, "existing": "m1", "change": "replaces", "sensitive": false}]} — leave out "existing" and "change" for something new, and reply {"memories": []} when there is nothing.`;

/** So viele vorhandene Memories sieht das Modell; ihre Nummern (m1, m2 …) gelten in dieser Reihenfolge. */
const SHOWN_MEMORIES = 60;
/** So viel vom Text einer vorhandenen Memory. Was länger ist, ersetzt niemand ungefragt (`replaceable`). */
const SHOWN_BODY_CHARS = 300;
/** Zeilen wie „About: …“/„Source: …“ sind Verknüpfungen, kein Wissen. */
export const factText = (body: string) => body.split("\n").filter((l) => !/^(About|Source|Replaces|Learned from|Saved by|Run|Chat):\s/.test(l.trim())).join("\n").trim();
/** Hat das Modell den ganzen Text gesehen? Nur dann kann sein neuer Text den alten ersetzen. */
export const replaceable = (m: MemoryRecord): boolean => factText(m.body).length <= SHOWN_BODY_CHARS;

export function memoryExtractorPrompt(exchange: string, existing: readonly MemoryRecord[]): string {
  const list = existing.slice(0, SHOWN_MEMORIES).map((m, i) => {
    const text = factText(m.body).replace(/\s+/g, " ");
    return `- m${i + 1}: ${m.title} (${m.kind})${text ? `: ${text.slice(0, SHOWN_BODY_CHARS)}` : ""}`;
  }).join("\n");
  return `Existing memories:\n${list || "(none)"}\n\nConversation:\n${exchange}`;
}

export function normalizedWords(s: string): string {
  return s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");
}

/** Gleiches Thema: gleich nach Normalisieren, eins im anderen enthalten oder die meisten Wörter gemeinsam. */
export function similarTitles(a: string, b: string): boolean {
  const x = normalizedWords(a), y = normalizedWords(b);
  if (!x || !y) return false;
  if (x === y || (Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x)))) return true;
  const wa = new Set(x.split(" ")), wb = new Set(y.split(" "));
  let common = 0;
  for (const w of wa) if (wb.has(w)) common += 1;
  return common / (wa.size + wb.size - common) >= 0.6;
}

const SENSITIVE = ["health", "medical", "diagnos", "illness", "therapy", "medication", "doctor", "salary", "debt", "bank account", "income", "finances", "pregnan",
  "gesundheit", "krank", "therapie", "medikament", "diagnose", "arzt", "gehalt", "schulden", "einkommen", "finanzen", "kontostand"];

export const looksSensitive = (text: string) => {
  const t = text.toLowerCase();
  return SENSITIVE.some((w) => t.includes(w));
};

/** Antwort des Modells (auch mit Codezaun oder Text drumherum) → höchstens drei Vorschläge. */
export function parseMemorySuggestions(answer: string, existing: readonly MemoryRecord[]): MemorySuggestion[] {
  const start = answer.search(/[{[]/);
  const end = Math.max(answer.lastIndexOf("}"), answer.lastIndexOf("]"));
  if (start < 0 || end <= start) return [];
  let v: unknown;
  try {
    v = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return [];
  }
  const items = Array.isArray(v) ? v : Array.isArray((v as { memories?: unknown })?.memories) ? (v as { memories: unknown[] }).memories : [];
  const out: MemorySuggestion[] = [];
  for (const raw of items) {
    if (raw === null || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const body = typeof item.body === "string" ? item.body.trim() : "";
    if (!title || !body) continue;
    const kind = MEMORY_KINDS.find((k) => k.toLowerCase() === String(item.type ?? "").toLowerCase()) ?? "Notes";
    const s: MemorySuggestion = { title: title.slice(0, 80), kind, body: body.slice(0, 1000), sensitive: item.sensitive === true || looksSensitive(title + " " + body) };
    if (typeof item.quote === "string" && item.quote.trim()) s.quote = item.quote.trim().slice(0, 500);
    if (item.clear === true) s.clear = true;
    const label = /^m(\d+)$/.exec(String(item.existing ?? ""));
    const named = label ? existing.slice(0, SHOWN_MEMORIES)[Number(label[1]) - 1] : undefined;
    const match = named ?? existing.find((m) => similarTitles(m.title, s.title));
    if (named && (item.change === "replaces" || item.change === "extends") && replaceable(named)) {
      if (normalizedWords(factText(named.body)) === normalizedWords(s.body)) continue;
      s.replaces = named.id;
    } else if (match) {
      if (normalizedWords(match.body).includes(normalizedWords(s.body))) continue;
      s.updates = match.id;
      s.title = match.title;
      s.kind = match.kind;
    }
    if (out.some((o) => similarTitles(o.title, s.title))) continue;
    out.push(s);
    if (out.length === MAX_MEMORY_SUGGESTIONS) break;
  }
  return out;
}

/** Ein Austausch fürs Extrahieren: die letzte Nutzer-Nachricht und die Antwort darauf (gekürzt). */
export function exchangeText(user: string, answer: string | undefined, limit = 6000, previous?: string): string {
  const before = previous?.trim() ? `Assistant, before that: ${previous.trim().slice(-1500)}\n\n` : "";
  return `${before}User: ${user}${answer === undefined ? "" : `\n\nAssistant: ${answer}`}`.slice(0, limit);
}

// MARK: Vorschläge im Transkript

/** Ereignis im Chat-Transkript (unbekannter Typ für ältere Versionen – bleibt erhalten, wird nicht gezeichnet). */
export interface MemorySuggestionEvent {
  type: "memorySuggestion";
  id: string;
  suggestion: MemorySuggestion;
  [key: string]: unknown;
}

export interface MemoryDecisionEvent {
  type: "memoryDecision";
  id: string;
  decision: "saved" | "dismissed" | "undone";
  /** Die gespeicherte Memory. */
  memoryID?: string;
  /** Ohne Nachfrage gemerkt (eigene, eindeutige Worte): die Zeile im Chat bietet Undo an. */
  auto?: boolean;
  /** Die Memory, die dabei überholt wurde; Undo holt sie zurück. */
  replacedID?: string;
  [key: string]: unknown;
}

export interface PendingMemory {
  id: string;
  suggestion: MemorySuggestion;
  state: "pending" | "saved" | "dismissed" | "undone";
  memoryID?: string;
  auto?: boolean;
  replacedID?: string;
}

/** Vorschläge und Entscheidungen eines Transkripts falten. */
export function memorySuggestionsOf(events: readonly { type: string; [key: string]: unknown }[]): PendingMemory[] {
  const out = new Map<string, PendingMemory>();
  for (const e of events) {
    if (e.type === "memorySuggestion") {
      const x = e as MemorySuggestionEvent;
      if (x.id && x.suggestion) out.set(x.id, { id: x.id, suggestion: x.suggestion, state: "pending" });
    } else if (e.type === "memoryDecision") {
      const x = e as MemoryDecisionEvent;
      const p = out.get(x.id);
      if (p) {
        p.state = x.decision;
        if (x.memoryID) p.memoryID = x.memoryID;
        if (x.auto) p.auto = true;
        if (x.replacedID) p.replacedID = x.replacedID;
      }
    }
  }
  return [...out.values()];
}
