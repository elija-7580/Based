// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Einstieg mit KI (Elijá, 26.12.2026): „ein gut durchgeführtes Onboarding … und nicht nur Daten importieren, sondern
// eigentlich gesamten Kontext geben“. Vier Schritte zwischen „Your data“ und der Wahl am Ende: Modelle verbinden, Team
// mit einem Modell je Agent, Wissen aus anderen Assistenten, andere KI-Apps am selben Gedächtnis. Jeder lässt sich
// überspringen. Welche es gibt, steht in welcomeTourSteps.ts.
import { useRef, type ReactNode } from "react";
import type { SetupStepID, TourStepID } from "../shell/firstRun.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { AppsStep } from "./setup/AppsStep.js";
import { ContextStep } from "./setup/ContextStep.js";
import { ModelsStep } from "./setup/ModelsStep.js";
import { TeamStep } from "./setup/TeamStep.js";
import { stepAfter } from "./welcomeTourSteps.js";

export interface SetupProps {
  client: StoreClient;
  steps: readonly TourStepID[];
  next: () => void;
  back: () => void;
  /** direkt zur Wahl am Ende */
  skip: () => void;
  onNavigate: (r: Route) => void;
  onImport: () => void;
}

const STEPS: Record<SetupStepID, (p: SetupProps) => ReactNode> = {
  models: (p) => <ModelsStep {...p} />, team: (p) => <TeamStep {...p} />, context: (p) => <ContextStep {...p} />, apps: (p) => <AppsStep {...p} />,
};

export function AiSetup({ step, steps, client, onGo, onNavigate, onImport }: {
  step: SetupStepID; steps: readonly TourStepID[]; client: StoreClient; onGo: (s: TourStepID) => void; onNavigate: (r: Route) => void; onImport: () => void;
}) {
  // „Continue“ rechnet mit den Schritten von jetzt: „team“ kommt erst dazu, wenn ein Modell verbunden ist.
  const now = useRef(steps);
  now.current = steps;
  const go = (delta: 1 | -1) => () => onGo(stepAfter(now.current, step, delta));
  return STEPS[step]({ client, steps, next: go(1), back: go(-1), skip: () => onGo("start"), onNavigate, onImport });
}
