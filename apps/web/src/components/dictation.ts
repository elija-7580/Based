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

/** A browser can emit the same final result more than once alongside a revised interim
 *  result. Retain a snapshot, then insert the confirmed text once when the session ends. */
export function listen(input: SpeechInput, language: string, events: DictationEvents) {
  let final = "";
  let ended = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const cleanup = () => {
    ended = true;
    clearTimeout(timeout);
    input.onstart = input.onresult = input.onerror = input.onend = null;
  };
  const finish = (problem?: string) => {
    if (ended) return;
    cleanup();
    events.finish(final, problem);
  };
  const abort = () => {
    if (ended) return;
    cleanup();
    try { input.abort(); } catch { /* Already inactive. */ }
  };
  input.lang = language;
  input.continuous = false;
  input.interimResults = true;
  input.onstart = () => { if (!ended) events.preview(""); };
  input.onresult = ({ results }) => {
    if (ended) return;
    const parts = Array.from(results);
    const join = (items: SpeechResult[]) => items.map((r) => r[0]?.transcript.trim()).filter(Boolean).join(" ");
    final = join(parts.filter((r) => r.isFinal));
    events.preview(join(parts));
  };
  input.onerror = ({ error }) => finish(speechProblem(error));
  input.onend = () => finish(final ? undefined : speechProblem("no-speech"));
  const stop = () => {
    if (ended) return;
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      if (ended) return;
      abort();
      events.finish(final, final ? undefined : speechProblem("no-speech"));
    }, 4000);
    try { input.stop(); } catch { abort(); events.finish(final, speechProblem("aborted")); }
  };
  timeout = setTimeout(stop, 60_000);
  try { input.start(); }
  catch { abort(); events.finish("", speechProblem("not-allowed")); }
  return { stop, abort };
}
