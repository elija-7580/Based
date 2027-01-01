// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Sprachanruf im Chat (28.12.2026): der Ablauf ohne Oberfläche und ohne Gerät. Gerät und Hülle hören und sprechen,
// die Antwort kommt als gewöhnliche Nachricht aus dem Gespräch. Hier steht nur, wer wann dran ist.
import { speakableText } from "./commands.js";

export type CallPhase = "listening" | "thinking" | "speaking" | "ended";

export interface CallPorts {
  /** Das Gesagte geht als Nachricht hinaus; zurück kommt die Kennung der Antwort. */
  say(text: string): Promise<string>;
  /** Die laufende Antwort anhalten. Was schon geschrieben ist, bleibt im Gespräch. */
  stop(answer: string): void;
  /** Einen Satz sprechen; `done` erst, wenn er zu Ende gesprochen ist (nicht nach `hush`). */
  speak(text: string, done: () => void): void;
  hush(): void;
  changed(phase: CallPhase, problem?: string): void;
}

/** Kurze Wörter vor einem Punkt, nach denen der Satz weitergeht. */
const SHORT = /(?:^|[\s(])(?:\p{L}|ca|bzw|usw|etc|vgl|nr|dr|mr|mrs|ms|st|vs|inkl|ggf|evtl|min|max|approx|no)\.$/iu;

/** Wo der erste fertige Satz ab `from` endet, sonst -1. „30. Januar“, „z. B.“ und „3.5“ beenden keinen. */
function sentenceEnd(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (text.startsWith("```", i)) {
      const close = text.indexOf("```", i + 3);
      if (close < 0) return -1;
      i = close + 2;
      continue;
    }
    if (c === "\n") {
      if (text.slice(from, i).trim()) return i + 1;
      continue;
    }
    if (!".!?…:".includes(c)) continue;
    let end = i + 1;
    while (end < text.length && /[.!?…"“”'’)\]*_]/.test(text[end]!)) end++;
    // Erst das Zeichen danach sagt, ob der Satz wirklich aus ist.
    if (end >= text.length) return -1;
    if (!/\s/.test(text[end]!)) continue;
    const head = text.slice(from, i + 1);
    if (c === "." && (/\d\.$/.test(head) || SHORT.test(head))) continue;
    return end;
  }
  return -1;
}

/** Die fertigen Sätze ab `from`, zum Sprechen gereinigt. `done`: Auch der Rest ist fertig. */
export function readySentences(text: string, from: number, done: boolean): { say: string[]; at: number } {
  const say: string[] = [];
  let at = from;
  for (let end = sentenceEnd(text, at); end >= 0; end = sentenceEnd(text, at)) {
    say.push(speakableText(text.slice(at, end)));
    at = end;
  }
  if (done && at < text.length) {
    say.push(speakableText(text.slice(at)));
    at = text.length;
  }
  return { say: say.filter((s) => /[\p{L}\p{N}]/u.test(s)), at };
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Ist das ein Hineinreden? Ein einzelnes Wort kann ein Husten sein, und was Based gerade selbst sagt, kann über den
 * Lautsprecher zurückkommen. „Stop“ und „Stopp“ gelten sofort.
 */
export function interrupts(heard: string, spoken: string): boolean {
  const said = words(heard);
  if (said.length === 0) return false;
  if (/^(stop|stopp|halt|warte|wait)$/.test(said[0]!)) return !words(spoken).includes(said[0]!);
  if (said.length < 2) return false;
  const own = new Set(words(spoken));
  return said.filter((w) => !own.has(w)).length >= Math.max(1, said.length / 2);
}

export class VoiceCall {
  phase: CallPhase = "listening";
  private answer: string | undefined;
  private at = 0;
  private done = false;
  private queue: string[] = [];
  private current: string | undefined;
  /** Jede Frage und jedes Unterbrechen beginnt eine neue Runde; Spätes aus der alten zählt nicht mehr. */
  private round = 0;

  constructor(private readonly ports: CallPorts) {}

  /** Zwischenstand der Erkennung: nur wichtig, solange Based spricht. */
  hearing(text: string): void {
    if (this.phase === "speaking" && this.current !== undefined && interrupts(text, this.current)) this.interrupt();
  }

  /** Ein Satz ist zu Ende gesprochen und erkannt. */
  async heard(text: string): Promise<void> {
    const said = text.trim();
    if (!said || this.phase === "ended") return;
    if (this.phase === "speaking") {
      if (this.current !== undefined && !interrupts(said, this.current)) return;
      this.interrupt();
    } else if (this.phase === "thinking") this.interrupt();
    const round = ++this.round;
    this.at = 0;
    this.done = false;
    this.move("thinking");
    try {
      const answer = await this.ports.say(said);
      if (round === this.round) this.answer = answer;
      else this.ports.stop(answer);
    } catch (e) {
      if (round === this.round) this.move("listening", e instanceof Error ? e.message : String(e));
    }
  }

  /** Die Antwort, soweit sie geschrieben ist. */
  answered(answer: string, text: string, done: boolean): void {
    if (answer !== this.answer || this.done || (this.phase !== "thinking" && this.phase !== "speaking")) return;
    this.done = done;
    const ready = readySentences(text, this.at, done);
    this.at = ready.at;
    this.queue.push(...ready.say);
    if (this.current === undefined) this.next();
  }

  /** Hineinreden oder ein Tipp auf den großen Knopf. */
  interrupt(): void {
    if (this.phase !== "speaking" && this.phase !== "thinking") return;
    this.quiet();
    this.move("listening");
  }

  end(): void {
    if (this.phase === "ended") return;
    this.quiet();
    this.move("ended");
  }

  private quiet(): void {
    this.round++;
    const running = this.done ? undefined : this.answer;
    this.answer = undefined;
    this.queue = [];
    if (this.current !== undefined) this.ports.hush();
    this.current = undefined;
    if (running !== undefined) this.ports.stop(running);
  }

  private next(): void {
    const line = this.queue.shift();
    this.current = line;
    if (line === undefined) {
      if (this.done) {
        this.answer = undefined;
        this.move("listening");
      } else this.move("thinking");
      return;
    }
    this.move("speaking");
    const round = this.round;
    this.ports.speak(line, () => { if (round === this.round) this.next(); });
  }

  private move(phase: CallPhase, problem?: string): void {
    if (phase === this.phase && problem === undefined) return;
    this.phase = phase;
    this.ports.changed(phase, problem);
  }
}
