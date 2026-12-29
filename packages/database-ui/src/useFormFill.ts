// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ausfüllen eines Formulars: Antworten, Prüfung, Absenden. Der Browser (apps/web/src/database/FormView.tsx) und die
// iPhone-App (layouts/SystemViews.tsx) füllen es mit demselben Zustand aus.
import { useMemo, useRef, useState } from "react";
import type { Database, DatabaseView, WorkspaceStore } from "@based/core";
import { answerFits, formQuestions, submitForm, validateAnswer, type FormAnswer, type FormAnswers, type FormQuestion } from "./logic/form.js";

export interface FormFill {
  questions: FormQuestion[]; answers: FormAnswers; errors: Record<string, string>;
  /** Wie viele Antworten hier schon abgeschickt wurden. */
  submitted: number;
  /** Wie oft das Absenden an einer Antwort scheiterte: `errors` gehört zu diesem Versuch. */
  refused: number;
  /** Eine Funktion bekommt die Antwort, wie sie gerade steht. */
  set: (q: FormQuestion, value: FormAnswer | ((now: FormAnswer | undefined) => FormAnswer)) => void;
  /** `false`: Es fehlt noch etwas, `errors` sagt was. */
  submit: () => boolean;
  dismiss: () => void;
}

/**
 * Angefangene Antworten je Ansicht, bis sie abgeschickt sind: „Edit form“ oder eine andere Ansicht dazwischen nimmt sie
 * nicht mit (C10-10). Nur im Speicher dieses Fensters.
 */
const begun = new Map<string, FormAnswers>();
const AGAIN_MS = 800;

export function useFormFill(store: WorkspaceStore, db: Database, view: DatabaseView): FormFill {
  const questions = useMemo(() => formQuestions(view, db), [view, db]);
  const [answers, setAnswers] = useState<FormAnswers>(() => begun.get(view.id) ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(0);
  const [refused, setRefused] = useState(0);
  // „Submit“ kann gleich auf den letzten Buchstaben folgen, bevor neu gezeichnet wurde.
  const now = useRef(answers), sentAt = useRef(0);
  const keep = (next: FormAnswers) => { 
    now.current = next;
    setAnswers(next);
    if (Object.keys(next).length) begun.set(view.id, next); else begun.delete(view.id);
  };
  // Eine Antwort, die nicht mehr zur Frage passt, steht nicht im Feld; beim Absenden sagt die Frage, warum sie noch einmal kommt.
  const shown = useMemo(() => Object.fromEntries(Object.entries(answers).filter(([id, a]) => answerFits(questions.find((q) => q.prop.id === id)?.prop.type ?? "text", a))), [answers, questions]);
  return {
    questions, answers: shown, errors, submitted, refused,
    set: (q, next) => {
      const value = typeof next === "function" ? next(answerFits(q.prop.type, now.current[q.prop.id]) ? now.current[q.prop.id] : undefined) : next;
      keep({ ...now.current, [q.prop.id]: value });
      // Fehler verschwindet, sobald die Antwort passt (geprüft wird erst beim Absenden).
      if (errors[q.prop.id] && !validateAnswer(q, value)) setErrors((e) => { const n = { ...e }; delete n[q.prop.id]; return n; });
    },
    submit: () => {
      // Der zweite Klick eines Doppelklicks trifft das eben geleerte Formular: Er legt keine leere Antwort an.
      if (!Object.keys(now.current).length && Date.now() - sentAt.current < AGAIN_MS) return true;
      const r = submitForm(store, view, now.current);
      if (!r.ok) { setErrors(r.errors); setRefused((n) => n + 1); return false; }
      setErrors({});
      keep({});
      sentAt.current = Date.now();
      setSubmitted((n) => n + 1);
      return true;
    },
    dismiss: () => setSubmitted(0),
  };
}
