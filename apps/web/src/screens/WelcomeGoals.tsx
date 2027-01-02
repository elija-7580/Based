// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #1048: die erste echte Aufgabe aus der Wahl am Ende des Einstiegs („Do a first task“). Drei Ziele, kein Muss: „Back“
// führt zur Wahl zurück, und später stehen dieselben Ziele in der Suche (App.tsx). Liegt die Seite eines Ziels im
// Papierkorb, kommt danach eine Frage statt einer ungefragten Rückkehr. Kein eigener Schritt des Merkers: Wer hier neu
// lädt, steht wieder auf der Wahl und hat nichts verloren.
//
// Beide Schirme sind ein Schritt mit Wegen, im Web und in der iPhone- und Android-App aus denselben Angaben gezeichnet.
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { featureVisible } from "../shell/beta.js";
import type { NativeStartStep } from "../mobile/nativeStart.js";
import { FIRST_GOALS, type FirstGoalID, type TrashedGoal } from "../worker/firstGoalList.js";
import { Desk } from "./Desk.js";
import { TRASHED_TITLE, TRASHED_WAYS, trashedText } from "./trashedGoal.js";
import { Choice } from "./WelcomeChoice.js";
import { lastInputWasPointer, useStepSwipe } from "./WelcomeTour.js";

/** Kennungen der beiden Schirme in der iPhone- und Android-App. */
export const GOALS_STEP = "goal";
export const TRASHED_STEP = "goal-trash";

/** Der Weg dorthin, als dritte Zeile der Wahl. */
export const GOALS_WAY = { id: "goals", title: "Do a first task", detail: "Plan a day, sort a note or compare offers. No account needed." } as const;

const GOALS = {
  title: "What do you want to do first?",
  lead: "You get an example page and one task in Tasks, on this device. No AI, nothing is sent.",
} as const;

const PREFIX = "goal-", TRASHED_PREFIX = "trash-";

/** Ohne den Bereich Tasks (Beta) gäbe es die Aufgabe nirgends zu sehen. */
export const goalsOffered = (): boolean => featureVisible("tasks");

/** Das Ziel bzw. die Entscheidung hinter einem Tipp. */
export const goalOf = (press: string): FirstGoalID | undefined => FIRST_GOALS.find((g) => PREFIX + g.id === press)?.id;
export const trashedOf = (press: string): TrashedGoal | undefined => TRASHED_WAYS.find((w) => TRASHED_PREFIX + w.id === press)?.id;
/** Der Weg eines Ziels, für den Fokus nach „Back“. */
export const goalWay = (goal: FirstGoalID): string => PREFIX + goal;

const waysStep = (id: string, back: string, title: string, lead: string, ways: NonNullable<NativeStartStep["ways"]>, busy: boolean): NativeStartStep => ({
  id, tone: "sun", figure: "tasks", title, lead, back, ways,
  buttons: [{ id: "back", label: "Back", quiet: true }], ...(busy ? { busy: true as const } : {}),
});

/** Die drei Ziele. */
export const goalsStep = (busy: boolean): NativeStartStep =>
  waysStep(GOALS_STEP, "start", GOALS.title, GOALS.lead, FIRST_GOALS.map((g) => ({ id: goalWay(g.id), title: g.title, detail: g.description })), busy);

/** Die Frage zur Seite im Papierkorb; `title` ist ihr Name. */
export const trashedStep = (title: string, busy: boolean): NativeStartStep =>
  waysStep(TRASHED_STEP, GOALS_STEP, TRASHED_TITLE, trashedText(title), TRASHED_WAYS.map((w) => ({ id: TRASHED_PREFIX + w.id, title: w.title, detail: w.detail })), busy);

interface WelcomeGoalsProps {
  step: NativeStartStep;
  /** Der Weg, auf dem der Fokus beginnt; ohne Angabe der erste. */
  focus?: string;
  /** Kennung eines Wegs oder „back“. */
  onPress: (id: string) => void;
}

/** Mit `key={step.id}` einsetzen: Jeder Schirm setzt den Fokus einmal. */
export function WelcomeGoals({ step, focus, onPress }: WelcomeGoalsProps) {
  const first = useRef<HTMLButtonElement>(null);
  const [quiet, setQuiet] = useState(lastInputWasPointer);
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    first.current?.focus({ preventScroll: true });
  }, []);
  const busy = step.busy === true, ways = step.ways ?? [];
  const back = () => { if (!busy) onPress("back"); };
  const swipe = useStepSwipe(undefined, back);
  const start = Math.max(0, ways.findIndex((w) => w.id === focus));

  return (
    <div className="content welcome" data-testid="welcome">
      <div className="column" data-testid="tour-step" data-step={step.id} data-quiet-focus={quiet ? "" : undefined} onKeyDown={() => setQuiet(false)} {...swipe}>
        <Desk tone={step.tone} figure={step.figure}>
          <h1 className="t-title">{step.title}</h1>
          <p className="t-desc welcome-lead">{step.lead}</p>
        </Desk>
        <div className="welcome-ways" role="group" aria-label={step.title}>
          {ways.map((w, i) => (
            <Choice key={w.id} {...(i === start ? { buttonRef: first } : {})} title={w.title} description={w.detail} disabled={busy} onChoose={() => onPress(w.id)} />
          ))}
        </div>
        <footer className="tour-actions"><BasedButton label="Back" variant="ghost" disabled={busy} onClick={back} /></footer>
      </div>
    </div>
  );
}
