// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Arbeit als Bild (docs/design/elements.md, „Schrittlinie“): `BasedStep` ist ein Schritt auf einer Linie, `BasedRing`
// der Fortschritt eines Projekts. Der Zustand steht in Form und Farbe des Zeichens und immer auch im Namen.
import type { ReactNode } from "react";

export type BasedStepState = "done" | "running" | "needs" | "queued" | "failed";
const STATE: Record<BasedStepState, string> = { done: "Done", running: "Working", needs: "Needs you", queued: "Next", failed: "Stopped" };

export interface BasedStepProps {
  title: string;
  state: BasedStepState;
  /** Wer daran arbeitet. */
  who: string;
  /** Zeichen für fertig und gescheitert (Haken, Kreuz); offene Zustände zeichnet das CSS. */
  icon?: ReactNode;
  onClick: () => void;
  testID?: string;
}

export function BasedStep({ title, state, who, icon, onClick, testID }: BasedStepProps) {
  return <button type="button" className="based-step" data-state={state} aria-label={`${STATE[state]}: ${title}, ${who}`} onClick={onClick} {...(testID ? { "data-testid": testID } : {})}>
    <span className="based-step-mark" aria-hidden="true">{icon}</span>
    <span className="based-step-title" data-tip={title}>{title}</span>
    <span className="t-meta">{state === "needs" || state === "failed" ? STATE[state] : who}</span>
  </button>;
}

export function BasedRing({ done, total }: { done: number; total: number }) {
  return <span className="based-ring" role="img" aria-label={total ? `${done} of ${total} steps done` : "No steps yet"}>
    <svg viewBox="0 0 36 36" aria-hidden="true">
      <circle cx="18" cy="18" r="16" />
      {done ? <circle cx="18" cy="18" r="16" pathLength={100} strokeDasharray={`${(done / total) * 100} 100`} /> : null}
    </svg>
    <span aria-hidden="true">{total ? `${done}/${total}` : "0"}</span>
  </span>;
}
