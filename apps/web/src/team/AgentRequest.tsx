// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Auftrag an den Hauptagenten, der auf dich wartet (Rückfrage oder Plan) oder noch keinen Lauf hat. Steht in der
// Vorschau unter Agents, bis 21.12.2026 in einem Dialog.
import { QuestionChoices } from "../components/QuestionChoices.js";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { taskCard } from "@based/brain/home";
import { BasedButton } from "@based/ui/astryx";
import type { TasksRuntime } from "../tasks/runtime.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";

export function AgentRequest({ snap, task, runner, readOnly, onSettings }: {
  snap: AgentSnapshot;
  task: AgentSnapshot["tasks"][number];
  runner: Pick<TasksRuntime["runner"], "answer" | "confirm" | "dismiss">;
  readOnly: boolean;
  onSettings: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const card = taskCard(task, snap.runs, (id) => snap.projects.find((p) => p.id === id)?.name);
  const decide = async (action: () => Promise<void>) => {
    if (busy || readOnly) return;
    setBusy(true);
    setError(undefined);
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const proposal = card.phase === "proposal";
  const question = card.phase === "question" ? card.question : undefined;
  // Die Frage nennt das Ergebnis meist schon („… Does this meet the goal?“); dann steht es nicht zweimal da.
  const said = card.answer ?? card.error ?? card.result;
  return (
    <div className="agent-request" data-testid="agent-request">
      <p>{card.input}</p>
      {card.plan.map((step) => <div key={step.id}>
        {step.label}{step.blocked ? " · blocked" : step.applied ? " · done" : step.needsOK && !card.danger ? " · needs OK" : ""}
        {step.graph ? <PlanGraphSteps waves={step.graph} /> : null}
      </div>)}
      {proposal ? card.reasons.map((reason, i) => <p key={i} className="t-desc">{reason}</p>) : null}
      {question ? <AgentQuestion text={question.text} /> : null}
      {said && !question?.text.includes(said) ? <AgentText text={said} /> : null}
      {readOnly ? <p className="t-desc">Read-only workspace</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {!readOnly && question && <QuestionChoices key={JSON.stringify([task.id, question])} taskID={task.id} question={question} projects={snap.projects} disabled={busy}
        onAnswer={(o, context) => decide(() => context ? runner.answer(task.id, o, context) : runner.answer(task.id, o))} />}
      <div className="agent-request-actions">
        {!readOnly && proposal && card.canConfirm ? <BasedButton label={card.confirmLabel} variant={card.danger ? "danger" : "primary"} disabled={busy} onClick={() => void decide(() => runner.confirm(task.id))} /> : null}
        {card.waiting === "no model set up" || (proposal && card.aboutBudget) ? <BasedButton label="AI settings" onClick={onSettings} /> : null}
        {!readOnly && (proposal || question) ? <BasedButton label={card.dismissLabel} variant="ghost" disabled={busy} onClick={() => void decide(() => runner.dismiss(task.id))} /> : null}
      </div>
    </div>
  );
}
