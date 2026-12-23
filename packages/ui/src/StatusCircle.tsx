// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Der Kreis, der sich füllt (docs/design/elements.md, „Gestaltung v13“, Punkt 3): ein Zeichen für den Stand von
// Aufgaben, Läufen, Schritten und Statusfeldern. Farbe hat nur, was auf den Nutzer wartet oder gescheitert ist.
// Das Zeichen steht nie allein: daneben oder im Namen der Zeile steht der Stand als Wort.

export type CircleState = "open" | "running" | "needs" | "done" | "failed" | "stopped";

const OF: Record<string, CircleState> = {
  running: "running", working: "running", active: "running", needsYou: "needs", done: "done",
  failed: "failed", blocked: "failed", cancelled: "stopped", stopped: "stopped",
};
/** Stand eines Laufs, Plans oder Agenten → Kreis; was hier fehlt (queued, idle, draft, waiting), ist offen. */
export const circleOf = (status: string): CircleState => OF[status] ?? "open";

const RING = 7.5;
const DISC = 8.3;

export function StatusCircle({ state, size = 18 }: { state: CircleState; size?: number }) {
  return (
    <svg className="status-circle" data-state={state} width={size} height={size} viewBox="0 0 18 18" fill="none" aria-hidden="true" strokeLinecap="round" strokeLinejoin="round">
      {state === "open" || state === "running" ? <circle cx="9" cy="9" r={RING} stroke="var(--ring)" strokeWidth="1.6" /> : null}
      {state === "running" ? <path d="M9 1.5a7.5 7.5 0 0 1 0 15" stroke="var(--ink)" strokeWidth="2" /> : null}
      {state === "needs" ? <><circle cx="9" cy="9" r={DISC} fill="var(--button)" /><circle cx="9" cy="9" r="2.9" fill="var(--button-ink)" /></> : null}
      {state === "done" ? <><circle cx="9" cy="9" r={DISC} fill="var(--tick)" /><path d="M5.5 9.3l2.4 2.4 4.7-5.2" stroke="var(--bg)" strokeWidth="1.8" /></> : null}
      {state === "stopped" ? <><circle cx="9" cy="9" r={DISC} fill="var(--tick)" /><path d="M6 9h6" stroke="var(--bg)" strokeWidth="1.8" /></> : null}
      {state === "failed" ? <><circle cx="9" cy="9" r={DISC} fill="var(--danger)" /><path d="M6.4 6.4l5.2 5.2M11.6 6.4l-5.2 5.2" stroke="var(--bg)" strokeWidth="1.8" /></> : null}
    </svg>
  );
}

/** Fortschritt eines Projekts: derselbe Kreis als Bogen. `part` von 0 bis 1. */
export function ProgressCircle({ part, size = 20 }: { part: number; size?: number }) {
  const round = 2 * Math.PI * 8;
  const shown = Math.min(1, Math.max(0, part));
  return (
    <svg className="status-circle" data-part={shown.toFixed(2)} width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8" stroke="var(--selected)" strokeWidth="3" />
      {shown > 0 ? <circle cx="10" cy="10" r="8" stroke="var(--ink)" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${round * shown} ${round}`} transform="rotate(-90 10 10)" /> : null}
    </svg>
  );
}
