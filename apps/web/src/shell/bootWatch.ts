// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Wartet beim Start etwas ungewöhnlich lange (Speicher, Sperre, Worker), steht im Diagnose-Log, was. Ein Fenster, das
// nicht fertig wird, erklärt sich so selbst: der Bericht nennt den Schritt statt nur „nicht bereit“.
import type { BootWait } from "../worker/bootSteps.js";
import { bootSteps } from "../worker/bootSteps.js";
import { diagnosticsLog } from "./diagnostics.js";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Eine Zeile je Zwischenfall; feste Namen, keine Nutzerinhalte. */
export function noteBootWait(w: BootWait) {
  if (w.state === "waiting") diagnosticsLog.add("warning", `boot: still waiting for ${w.step} after ${seconds(w.ms)}`);
  else if (w.state === "done") diagnosticsLog.add("info", `boot: ${w.step} answered after ${seconds(w.ms)}`);
  else diagnosticsLog.add("warning", `boot: ${w.step}: ${w.detail ?? "no answer"} (${seconds(w.ms)})`);
}

/** Schritt des Hauptthreads beobachten (ändert nichts an ihm). */
export const watchStep = bootSteps(noteBootWait);

/** `p`, aber höchstens `ms`: danach geht es ohne die Antwort weiter (sie kommt später noch an). */
export function atMost(p: Promise<unknown>, ms: number): Promise<"answered" | "late"> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve("late"), ms);
    const done = () => { clearTimeout(timer); resolve("answered"); };
    p.then(done, done);
  });
}
