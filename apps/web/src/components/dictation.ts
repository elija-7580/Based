// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

interface SpeechResult { isFinal: boolean; 0?: { transcript: string } }
export interface SpeechInput {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type Recognition = new () => SpeechInput;
export function speechInput(win: Window): Recognition | undefined {
  const browser = win as Window & { SpeechRecognition?: Recognition; webkitSpeechRecognition?: Recognition };
  return browser.isSecureContext ? browser.SpeechRecognition ?? browser.webkitSpeechRecognition : undefined;
}

export function insertSpeech(draft: string, start: number, end: number, words: string) {
  const before = draft.slice(0, start);
  const after = draft.slice(end);
  const text = words.trim();
  const left = before + (/[^\s([{]$/u.test(before) && !/^[.,?!:;)]/u.test(text) ? " " : "") + text;
  return { text: left + (/^[^\s.,?!:;)}\]]/u.test(after) ? " " : "") + after, cursor: left.length };
}

function speechProblem(error: string) {
  if (error === "not-allowed" || error === "service-not-allowed") return "Allow microphone and speech recognition access, then try again.";
  if (error === "audio-capture") return "No microphone is available. Check your audio input.";
  if (error === "network") return "The speech service could not connect.";
  if (error === "no-speech") return "No speech detected. Try again closer to the microphone.";
  if (error === "language-not-supported") return "The speech service does not support your device language.";
  return "Dictation is unavailable here.";
}

interface DictationEvents {
  preview: (text: string) => void;
  finish: (text: string, problem?: string) => void;
}

/** Browser results are cumulative within one recognition cycle, but start at zero
 * again after a pause. Keep only confirmed words across cycles. */
export function listen(input: SpeechInput, language: string, events: DictationEvents) {
  let committed = "", current = "";
  let started = false, ended = false, stopping = false, waiting = false, emptyStarts = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = (tail: string) => [committed, tail].filter(Boolean).join(" ");
  const cleanup = () => {
    ended = true;
    clearTimeout(timer);
    input.onstart = input.onresult = input.onerror = input.onend = null;
  };
  const abort = () => {
    if (ended) return;
    cleanup();
    try { input.abort(); } catch { /* Already inactive. */ }
  };
  const finish = (problem?: string, force = false) => {
    if (ended) return;
    const words = text(current);
    if (force) abort();
    else cleanup();
    events.finish(words, problem ?? (words ? undefined : speechProblem("no-speech")));
  };
  const start = () => {
    if (ended || stopping) return;
    waiting = false;
    startedAt = Date.now();
    try { input.start(); }
    catch { finish(speechProblem("not-allowed"), true); }
  };
  input.lang = language;
  input.continuous = true;
  input.interimResults = true;
  input.onstart = () => {
    if (ended || waiting) return;
    started = true;
    events.preview(committed);
  };
  input.onresult = ({ results }) => {
    if (ended || waiting) return;
    started = true;
    const parts = Array.from(results);
    const join = (items: SpeechResult[]) => items.map(r => r[0]?.transcript.trim()).filter(Boolean).join(" ");
    current = join(parts.filter(r => r.isFinal));
    events.preview(text(join(parts)));
  };
  input.onerror = ({ error }) => {
    // no-speech is followed by end. Never retry a permission or service error.
    if (error !== "no-speech") finish(speechProblem(error));
  };
  input.onend = () => {
    if (ended || waiting) return;
    if (stopping) return finish();
    // Bound a broken engine that immediately closes repeatedly, without a speech deadline.
    emptyStarts = !current && Date.now() - startedAt < 1000 ? emptyStarts + 1 : 0;
    if (emptyStarts >= 3) return finish("Speech recognition stopped. Check your microphone and try again.");
    committed = text(current);
    current = "";
    waiting = true;
    // An engine may end before it ever starts. Only a start or actual
    // speech, never an empty end event, can switch on the recording UI.
    if (committed) events.preview(committed);
    timer = setTimeout(start, 150);
  };
  const stop = () => {
    if (ended || stopping) return;
    if (!started) { abort(); events.finish(""); return; }
    stopping = true;
    if (waiting) return finish();
    timer = setTimeout(() => finish(undefined, true), 4000);
    try { input.stop(); } catch { finish(undefined, true); }
  };
  start();
  return { stop, abort };
}
