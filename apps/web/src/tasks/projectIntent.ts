// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

// Von der Projektseite in den Bereich Tasks, gefiltert auf dieses Projekt (Abnahme 22.12.2026, „Projekte mit
// Roadmap“). Der Filter eines Projekts ist ein Zustand des Bereichs, keine eigene Route: wie bei „Neu…“
// (shell/createIntent.ts) legt der Aufrufer den Wunsch ab und öffnet den Bereich; ist er schon offen, hört er das
// Ereignis, sonst holt er sich den Wunsch beim Einhängen ab.

import { useEffect, useRef } from "react";

export interface TasksProjectIntent {
  /** Option der Auswahl „Project“ im Aufgaben-Tracker. */
  optionID: string;
  /** Layout der Ansicht, die geöffnet werden soll (`timeline` = Gantt); ohne bleibt die zuletzt offene. */
  view?: "timeline";
}

const EVENT = "based:tasks-project";
let pending: TasksProjectIntent | undefined;

/** Wunsch ablegen und melden. Danach den Bereich öffnen (`onNavigate({ name: "tasks" })`). */
export function showTasksOfProject(intent: TasksProjectIntent) {
  pending = intent;
  window.dispatchEvent(new CustomEvent(EVENT));
}

function take(): TasksProjectIntent | undefined {
  const p = pending;
  pending = undefined;
  return p;
}

/** Im Bereich Tasks: offenen Wunsch beim Einhängen oder beim Ereignis ausführen. */
export function useTasksProjectIntent(run: (intent: TasksProjectIntent) => void) {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const on = () => { const p = take(); if (p) latest.current(p); };
    on();
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
}
