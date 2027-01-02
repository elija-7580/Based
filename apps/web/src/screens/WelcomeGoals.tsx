// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// #1048: die erste echte Aufgabe aus der Wahl am Ende des Einstiegs („Do a first task“). Drei Ziele, kein Muss: „Back“
// führt zur Wahl zurück, und später stehen dieselben Ziele in der Suche (App.tsx). Kein eigener Schritt des Merkers:
// Wer hier neu lädt, steht wieder auf der Wahl und hat nichts verloren.
import { BasedButton } from "@based/ui/astryx";
import { useEffect, useRef, useState } from "react";
import { featureVisible } from "../shell/beta.js";
import type { NativeStartStep } from "../mobile/nativeStart.js";
import { FIRST_GOALS, type FirstGoalID } from "../worker/firstGoalList.js";
import { Desk } from "./Desk.js";
import { Choice } from "./WelcomeChoice.js";
import { lastInputWasPointer, useStepSwipe } from "./WelcomeTour.js";

/** Kennung des Schirms in der iPhone- und Android-App. */
export const GOALS_STEP = "goal";

/** Der Weg dorthin, als dritte Zeile der Wahl. */
export const GOALS_WAY = { id: "goals", title: "Do a first task", detail: "Plan a day, sort a note or compare offers. No account needed." } as const;

const GOALS = {
  title: "What do you want to do first?",
  lead: "You get an example page and one task in Tasks, on this device. No AI, nothing is sent.",
} as const;

const PREFIX = "goal-";

/** Ohne den Bereich Tasks (Beta) gäbe es die Aufgabe nirgends zu sehen. */
export const goalsOffered = (): boolean => featureVisible("tasks");

/** Das Ziel hinter einem Tipp in der App. */
export const goalOf = (press: string): FirstGoalID | undefined => FIRST_GOALS.find((g) => PREFIX + g.id === press)?.id;

export function nativeGoals(busy: boolean): NativeStartStep {
  return {
    id: GOALS_STEP, tone: "sun", figure: "tasks", title: GOALS.title, lead: GOALS.lead, back: "start",
    ways: FIRST_GOALS.map((g) => ({ id: PREFIX + g.id, title: g.title, detail: g.description })),
    buttons: [{ id: "back", label: "Back", quiet: true }], ...(busy ? { busy: true as const } : {}),
  };
}

interface WelcomeGoalsProps {
  busy: boolean;
  onChoose: (goal: FirstGoalID) => void;
  onBack: () => void;
}

export function WelcomeGoals({ busy, onChoose, onBack }: WelcomeGoalsProps) {
  const first = useRef<HTMLButtonElement>(null);
  const [quiet, setQuiet] = useState(lastInputWasPointer);
  useEffect(() => {
    setQuiet(lastInputWasPointer());
    first.current?.focus({ preventScroll: true });
  }, []);
  const back = () => { if (!busy) onBack(); };
  const swipe = useStepSwipe(undefined, back);

  return (
    <div className="content welcome" data-testid="welcome">
      <div className="column" data-testid="tour-step" data-step={GOALS_STEP} data-quiet-focus={quiet ? "" : undefined} onKeyDown={() => setQuiet(false)} {...swipe}>
        <Desk tone="sun" figure="tasks">
          <h1 className="t-title">{GOALS.title}</h1>
          <p className="t-desc welcome-lead">{GOALS.lead}</p>
        </Desk>
        <div className="welcome-ways" role="group" aria-label={GOALS.title}>
          {FIRST_GOALS.map((g, i) => (
            <Choice key={g.id} {...(i === 0 ? { buttonRef: first } : {})} title={g.title} description={g.description} disabled={busy} onChoose={() => onChoose(g.id)} />
          ))}
        </div>
        <footer className="tour-actions"><BasedButton label="Back" variant="ghost" disabled={busy} onClick={back} /></footer>
      </div>
    </div>
  );
}
