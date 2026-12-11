// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Räumt ein Transkript auf, bevor es gespeichert wird: Zeilen, die whisper über Stille erfindet, und Zeilen des
// Mikrofons, die nur die Stimme der anderen aus den Lautsprechern wiederholen.
//
// Wortlisten, Muster und Schwellen sind aus Yogurt übernommen und an Baseds Segmente angepasst:
//   https://github.com/FrigadeHQ/yogurt  (app/src/main/asr/hallucination.ts, app/src/main/asr/echo.ts)
//   MIT License, Copyright (c) 2026 Frigade
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
//   documentation files (the "Software"), to deal in the Software without restriction, including without limitation
//   the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and
//   to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above
//   copyright notice and this permission notice shall be included in all copies or substantial portions of the
//   Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
//   LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT
//   SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
//   OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
//   DEALINGS IN THE SOFTWARE.
// Anders als Yogurt kennt Based hier die Lautstärke einer Zeile nicht. Deshalb fallen mehrdeutige Zeilen („Thank
// you“) nur weg, wenn sie sich direkt wiederholen, und Echo nur bei langen, fast wortgleichen Zeilen.
import type { TranscriptSegment } from "@based/core";

/** Wörter, klein und ohne Satzzeichen. Text ohne Leerzeichen (Japanisch, Chinesisch) zählt je Zeichen. */
export function tokens(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.flatMap((w) => (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(w) ? [...w] : [w]));
}

/** Anteil der Wörter des kürzeren Textes, die der andere auch hat (jedes so oft, wie es in beiden vorkommt). */
export function tokenOverlap(a: string, b: string): number {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const left = new Map<string, number>();
  for (const w of tb) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of ta) { const n = left.get(w) ?? 0; if (n > 0) { shared++; left.set(w, n - 1); } }
  return shared / Math.min(ta.length, tb.length);
}

const norm = (x: string) => tokens(x).join(" ");

/** Stehende Zeilen aus Video-Untertiteln, die in einem Meeting niemand sagt: immer weg. */
const NEVER_SAID = new Set([
  "thanks for watching", "thank you for watching", "thanks for watching bye", "please subscribe", "like and subscribe",
  "for more information visit www fema org", "subtitles by the amara org community", "untertitel der amara org community",
  "sous titres réalisés para la communauté d amara org", "sous titres réalisés par la communauté d amara org",
  "ご視聴ありがとうございました", "продолжение следует", "gracias por ver el video", "gracias por ver el vídeo", "gracias por ver",
  "suscríbete", "suscríbete al canal", "subtítulos realizados por la comunidad de amara org", "vielen dank fürs zuschauen",
  "untertitel im auftrag des zdf für funk 2017", "bis zum nächsten mal",
].map(norm));

/** Zeilen, die whisper über Stille schreibt, die Menschen aber auch wirklich sagen: nur weg, wenn sie sich wiederholen. */
const MAYBE_SAID = new Set(["you", "thank you", "thank you very much", "thanks", "thank you bye", "bye", "bye bye", "gracias", "muchas gracias", "danke", "vielen dank", "tschüss"].map(norm));

/** Eine stehende Zeile, die nie gesagt wird. */
export const isStockLine = (text: string): boolean => NEVER_SAID.has(norm(text));
/** Eine Zeile, die whisper oft über Stille schreibt. */
export const isSilenceGuess = (text: string): boolean => NEVER_SAID.has(norm(text)) || MAYBE_SAID.has(norm(text));

/** Der Abspann eines untertitelten Videos („Subtitles by …“), mit jedes Mal anderem Namen. */
const CREDITS = [
  /^редактор субтитров(?!\p{L})/iu, /^субтитры (?:сделал|создавал|подготовил|делал|выполнил|создал)\p{L}*/iu, /^[Кк]орректор\s+\p{Lu}\.\s?\p{Lu}/u,
  /^(?:subtitles|subtitled|captions|captioned|captioning) by(?!\p{L})/iu, /^untertitel(?:ung)?\s+(?:im auftrag|des|der|von)(?!\p{L})/iu,
  /^sous[- ]titr(?:age|es?)(?!\p{L})(?!\s+(?:sont|est|en|du|de la|pour)(?!\p{L}))/iu, /^sottotitoli (?:creati|a cura|di|e revisione)(?!\p{L})/iu,
  /^subtítulos (?:realizados|por|hechos|creados)(?!\p{L})/iu, /^legendas (?:pela|por|feitas)(?!\p{L})/iu, /^napisy (?:wykonane|stworzone|przygotowa)/iu,
  /^ondertiteling (?:door|van)(?!\p{L})/iu, /^字幕(?:由|提供|制作|製作)/u,
];
const CREDIT_MAX_CHARS = 80;
export const isSubtitleCredit = (text: string): boolean => {
  const t = text.normalize("NFKC").trim();
  return t.length <= CREDIT_MAX_CHARS && CREDITS.some((re) => re.test(t));
};

/** Das Transkript ohne erfundene Zeilen. `before`: was schon gespeichert ist (für Wiederholungen im Live-Betrieb). */
export function dropHallucinations(segments: readonly TranscriptSegment[], before: readonly TranscriptSegment[] = []): TranscriptSegment[] {
  const out: TranscriptSegment[] = [];
  const sorted = [...segments].sort((a, b) => a.s - b.s);
  // die Zeile davor auf derselben Spur, auch wenn sie selbst wegfällt (sonst bliebe die letzte einer Schleife stehen)
  const prevOf = (i: number, tr: TranscriptSegment["tr"]) => {
    for (let k = i - 1; k >= 0; k--) if (sorted[k]!.tr === tr) return sorted[k];
    for (let k = before.length - 1; k >= 0; k--) if (before[k]!.tr === tr) return before[k];
    return undefined;
  };
  for (const [i, s] of sorted.entries()) {
    const text = s.t.trim();
    if (!tokens(text).length || isStockLine(text) || isSubtitleCredit(text)) continue;
    if (MAYBE_SAID.has(norm(text))) {
      // Dieselbe Zeile direkt davor oder danach auf derselben Spur: whisper hängt über Stille in einer Schleife.
      const key = norm(text);
      const prev = prevOf(i, s.tr);
      const next = sorted.slice(i + 1).find((x) => x.tr === s.tr);
      if ((prev && norm(prev.t) === key) || (next && norm(next.t) === key)) continue;
    }
    out.push(s);
  }
  return out;
}

const WINDOW_S = 1.5;
/** Ab so vielen Wörtern wird verglichen; kürzere Antworten („I can do that“) teilen ihre Wörter zu leicht. */
const MIN_ECHO_TOKENS = 6;
const ECHO_SHARE = 0.8;

/**
 * Ohne Kopfhörer hört das Mikrofon die anderen aus den Lautsprechern mit: derselbe Satz steht dann auf beiden Spuren.
 * Der Systemton ist sauber, also fällt die Kopie auf dem Mikrofon weg. Nur lange, fast wortgleiche Zeilen zur selben Zeit.
 */
export function dropEcho(segments: readonly TranscriptSegment[], others: readonly TranscriptSegment[] = segments): TranscriptSegment[] {
  const them = others.filter((s) => s.tr === "system" && tokens(s.t).length >= 3);
  if (!them.length) return [...segments];
  return segments.filter((m) => {
    if (m.tr !== "microphone" || tokens(m.t).length < MIN_ECHO_TOKENS) return true;
    return !them.some((o) => m.s <= o.e + WINDOW_S && m.e >= o.s - WINDOW_S && tokenOverlap(m.t, o.t) >= ECHO_SHARE);
  });
}

/** Beides zusammen, für das fertige Transkript und für Live-Stücke (`before`: schon gespeicherte Zeilen). */
export function cleanTranscript(segments: readonly TranscriptSegment[], before: readonly TranscriptSegment[] = []): TranscriptSegment[] {
  const kept = dropHallucinations(segments, before);
  return dropEcho(kept, [...before, ...kept]);
}
