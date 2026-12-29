// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Rahmen der Schritte zum Einrichten (screens/AiSetup.tsx): Tisch, Zeilen, Knöpfe unten. Aussehen und Tasten wie in
// den übrigen Schritten (WelcomeTour.tsx).
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SetupStepID, TourStepID } from "../../shell/firstRun.js";
import { Icon } from "../../icons.js";
import { Desk, type FigureName, type Tone } from "../Desk.js";
import { lastInputWasPointer, TourProgress } from "../WelcomeTour.js";
import "../welcome.css";

export interface SetupButton { label: string; onClick: () => void; busy?: boolean; disabled?: boolean }

const DESK: Record<SetupStepID, [Tone, FigureName]> = { models: ["sun", "plug"], team: ["peach", "crew"], context: ["lilac", "move"], apps: ["mint", "safe"] };

export function SetupFrame({ step, steps, title, lead, back, leave, next, forward, busy = false, children }: {
  step: SetupStepID; steps: readonly TourStepID[]; title: string; lead: string; back: () => void;
  /** der leise Knopf: überspringen oder ohne diesen Schritt weiter */
  leave: SetupButton | undefined; next: SetupButton; children: ReactNode;
  /** Pfeil nach rechts; fehlt, solange der Knopf etwas speichert oder anlegt */
  forward?: (() => void) | undefined;
  /** Etwas wird gerade gespeichert: Der Weg zurück wartet, sonst träfe die Antwort ein anderes Formular (Astra, 27.12.2026, E14-001, E14-009). */
  busy?: boolean;
}) {
  const root = useRef<HTMLElement>(null);
  const [quiet, setQuiet] = useState(lastInputWasPointer);
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    root.current?.querySelector<HTMLElement>(".tour-next button")?.focus({ preventScroll: true });
  }, [step]);
  // Pfeile blättern nur von den Knöpfen unten aus: In Feldern und Menüs dieser Schritte gehören sie dem Text und der Liste.
  const onKey = (e: KeyboardEvent) => {
    setQuiet(false);
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || !(e.target as Element).closest?.(".setup-actions")) return;
    if (e.key === "ArrowRight" && forward) { e.preventDefault(); forward(); }
    if (e.key === "ArrowLeft" && !busy) { e.preventDefault(); back(); }
  };
  return (
    <section ref={root} className="welcome-tour" aria-labelledby="tour-title" data-testid="tour-step" data-step={step} data-arrow-nav="off" data-quiet-focus={quiet ? "" : undefined} onKeyDown={onKey}>
      <Desk tone={DESK[step][0]} figure={DESK[step][1]}>
        <TourProgress steps={steps} at={step} />
        <h1 id="tour-title" className="t-title">{title}</h1>
        <p className="t-desc welcome-lead">{lead}</p>
      </Desk>
      {children}
      <footer className="tour-actions setup-actions">
        <BasedButton label="Back" variant="ghost" disabled={busy} onClick={back} />
        <span className="grow" />
        {leave ? <BasedButton label={leave.label} variant="ghost" disabled={leave.disabled ?? false} onClick={leave.onClick} /> : null}
        <span className="tour-next"><BasedButton label={next.label} variant="primary" busy={next.busy ?? false} disabled={next.disabled ?? false} onClick={next.onClick} /></span>
      </footer>
    </section>
  );
}

/** Eine Zeile: Zeichen, Name, ein Satz, rechts eine Bedienung. `children` klappt darunter auf (Anmeldung, Schlüssel, Befehl). */
export function SetupRow({ mark, title, text, aside, children, testID }: { mark?: ReactNode; title: string; text?: ReactNode; aside?: ReactNode; children?: ReactNode; testID?: string }) {
  return (
    <li className="tour-point setup-row" data-testid={testID}>
      {mark ? <span className="tile" aria-hidden="true">{mark}</span> : null}
      <span className="welcome-choice-text">
        <span className="tour-point-title"><strong>{title}</strong></span>
        {text ? <span className="t-desc">{text}</span> : null}
      </span>
      {aside ? <span className="setup-aside">{aside}</span> : null}
      {children ? <section className="setup-panel" aria-label={title}>{children}</section> : null}
    </li>
  );
}

/** Verbunden: Haken und Wort. */
export const Connected = ({ label = "Connected" }: { label?: string }) => <span className="setup-done t-meta" role="status"><Icon name="check" size={16} />{label}</span>;
