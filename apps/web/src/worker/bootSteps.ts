// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Schritte des Starts, die auf den Browser warten (Speicher, Sperren, Worker). Jeder davon kann ausbleiben: WebKit lässt
// Anfragen vereinzelt liegen, und auf einer gedrosselten Platte dauert jeder fsync Sekunden. Hier steht, wie lange ein
// Schritt darf, und wer es erfährt.

export interface BootWait {
  /** Fester Name des Schritts. */
  step: string;
  /** `waiting`: dauert schon lange; `done`: kam doch noch; `failed`: dieser Versuch ist aufgegeben. */
  state: "waiting" | "done" | "failed";
  ms: number;
  detail?: string;
}

/** Ab hier steht ein wartender Schritt im Log. */
export const WAIT_NOTE_MS = 3000;

/** Beobachtet Schritte: meldet einen, der länger als `noteMs` wartet, und noch einmal, wenn er fertig ist. */
export function bootSteps(report: (w: BootWait) => void, noteMs = WAIT_NOTE_MS) {
  return function watch<T>(step: string, run: Promise<T>, after = noteMs): Promise<T> {
    const t0 = Date.now();
    let told = false;
    const timer = setTimeout(() => { told = true; report({ step, state: "waiting", ms: Date.now() - t0 }); }, after);
    const end = () => { clearTimeout(timer); if (told) report({ step, state: "done", ms: Date.now() - t0 }); };
    run.then(end, end);
    return run;
  };
}

/** Der Browser hat auf einen Schritt nicht geantwortet (kein Fehler, einfach nichts). */
export class NoAnswer extends Error {
  override name = "NoAnswer";
  constructor(readonly step: string, readonly ms: number) { super(`${step} did not answer`); }
}

/** `run` mit Frist; danach `NoAnswer`. Der Schritt selbst läuft weiter – wer aufgibt, muss damit umgehen. */
export function answerWithin<T>(step: string, run: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new NoAnswer(step, ms)), ms);
    run.then((v) => { clearTimeout(timer); resolve(v); }, (e: unknown) => { clearTimeout(timer); reject(e as Error); });
  });
}
