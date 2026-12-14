// BSD-225 / BSD-407 Teil 6.6: Was beide Editoren für „Ask AI“ von der Shell brauchen (ohne BlockNote, bleibt nach Teil 4).
// Ausbau nach dem Muster des AI-Writers von AppFlowy (AppFlowy-IO/AppFlowy, AGPL-3.0-or-later; nur Aufbau übernommen,
// kein Code): Antwort kommt live, eine Änderung an der Auswahl ist als Vorher/Nachher sichtbar, Nachschärfen hält den
// Verlauf, Befehle mit festem Prompt.

/** Ein früherer Versuch in derselben Ask-AI-Sitzung: Anweisung und Antwort (fürs Nachschärfen). */
export interface AITurn { prompt: string; text: string }

export interface AIWriteRequest {
  prompt: string;
  /** Markierter Text (Markdown). */
  selection?: string | undefined;
  /** Text der Seite als Kontext (bei „Continue writing“ nur bis zur Stelle). */
  page: string;
  /** Frühere Versuche dieser Sitzung, ältester zuerst; der letzte ist die Antwort, die nachgeschärft wird. */
  history?: AITurn[] | undefined;
}

/** Was der Editor von der Shell für AI braucht. */
export interface EditorAI {
  /**
   * Text (Markdown) zur Anweisung. `onText` bekommt beim Schreiben den Stand bis jetzt (ganzer Text, nicht nur das
   * Stück), damit die Vorschau live mitläuft; Engines ohne Streaming rufen es nie und liefern nur das Ergebnis.
   */
  write(request: AIWriteRequest, signal: AbortSignal, onText?: (soFar: string) => void): Promise<string>;
  /** Ist ein Modell eingerichtet? Nur dann öffnet die Leertaste auf leerer Zeile das Feld (/AI und Formatleiste immer). */
  available?: (() => boolean) | undefined;
}

/**
 * `edit`: die Antwort ersetzt die Auswahl (Vorher/Nachher sichtbar). `answer`: die Antwort steht neben dem Text
 * (Erklären, Zusammenfassen) und kann nur darunter eingefügt werden.
 */
export type AIActionKind = "edit" | "answer";
export interface AIAction { label: string; prompt: string; kind: AIActionKind }

export const SELECTION_ACTIONS: readonly AIAction[] = [
  { label: "Improve writing", prompt: "Improve the writing of the selected text. Keep its meaning and language.", kind: "edit" },
  { label: "Fix spelling & grammar", prompt: "Fix spelling and grammar in the selected text. Change nothing else.", kind: "edit" },
  { label: "Make shorter", prompt: "Make the selected text shorter. Keep the key points.", kind: "edit" },
  { label: "Make longer", prompt: "Make the selected text longer with relevant detail. Keep its tone and language.", kind: "edit" },
  { label: "Summarize", prompt: "Summarize the selected text in a few sentences.", kind: "answer" },
  { label: "Explain", prompt: "Explain the selected text concisely, in the language of the text.", kind: "answer" },
];

/** Ohne Auswahl (leere Zeile, Slash): schreibt an der Stelle weiter. */
export const WRITE_ACTIONS: readonly AIAction[] = [
  { label: "Continue writing", prompt: "Continue writing from where the page stops. Match its tone, language and format. Do not repeat what is there.", kind: "answer" },
  { label: "Summarize page", prompt: "Summarize the page in a few sentences.", kind: "answer" },
  { label: "Find action items", prompt: "List the action items in the page as a to-do list (- [ ] …). Only what the page says.", kind: "answer" },
];

export type DiffPart = ["same" | "removed" | "added", string];

/**
 * Wort-Diff alt → neu für die Vorher/Nachher-Ansicht (Wörter samt folgendem Leerraum, LCS). Große Texte: alles alt
 * entfernt, alles neu hinzugefügt – die Vorschau bleibt schnell.
 */
export function wordDiff(old: string, neu: string): DiffPart[] {
  const split = (s: string) => s.match(/\s*\S+\s*|\s+/g) ?? [];
  const a = split(old), b = split(neu);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const ma = a.slice(pre, a.length - suf), mb = b.slice(pre, b.length - suf);
  const out: DiffPart[] = [];
  const push = (kind: DiffPart[0], s: string) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last && last[0] === kind) last[1] += s;
    else out.push([kind, s]);
  };
  push("same", a.slice(0, pre).join(""));
  const n = ma.length, m = mb.length;
  if (n * m > 1_000_000) {
    push("removed", ma.join(""));
    push("added", mb.join(""));
  } else {
    const w = m + 1;
    const t = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        t[i * w + j] = ma[i] === mb[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
      }
    }
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && ma[i] === mb[j]) { push("same", ma[i]!); i++; j++; }
      else if (i < n && (j === m || t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) { push("removed", ma[i]!); i++; }
      else { push("added", mb[j]!); j++; }
    }
  }
  push("same", a.slice(a.length - suf).join(""));
  return out;
}

/**
 * Vorher/Nachher zum Lesen: Bleibt weniger als die Hälfte des neuen Textes gleich (Umschreiben statt Korrektur),
 * stehen alt und neu als Ganzes untereinander (wie bei AppFlowy), sonst der Wort-Diff.
 */
export function readableDiff(old: string, neu: string): DiffPart[] {
  const parts = wordDiff(old, neu);
  const same = parts.reduce((n, [k, s]) => n + (k === "same" ? s.trim().length : 0), 0);
  if (neu.trim() && old.trim() && same < neu.trim().length / 2) return [["removed", old], ["added", neu]];
  return parts;
}
