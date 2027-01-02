// BSD-197 (Mockup v10, TaskCardsV10): die Auftragskarte direkt über dem Composer. Zeigt live den Zustand aus dem
// Record (Received → Understanding → Rückfrage · Vorschlag → läuft → erledigt / beantwortet / Fallback). Skill-Chips
// und Redact-Platzhalter liefert der Kern noch nicht – sie erscheinen hier deshalb (noch) nicht.
import { QuestionChoices, type AnswerContext } from "../components/QuestionChoices.js";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import type { ReactNode } from "react";
import { StatusCircle } from "@based/ui";
import { ModelState, type ModelSetup } from "../components/ModelState.js";
import { Button } from "@astryxdesign/core/Button";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { BasedButton, BasedLinkRow, BasedShowMore } from "@based/ui/astryx";
import { resultLine } from "@based/brain";
import type { TaskCardView } from "@based/brain/home";
import { Icon } from "../icons.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";

export interface TaskCardHandlers {
  /** Die Antwort gesetzt statt als Text; am Telefon steht sie groß im Blatt (phone/PhoneAsk.tsx). */
  answerView?: ReactNode;
  projects?: import("@based/brain").AgentSnapshot["projects"];
  onAnswer: (option: string, context?: AnswerContext) => unknown;
  onConfirm: () => void;
  onFile: () => void;
  onUndo: () => void;
  retryBlocked?: string | undefined;
  onRetry: () => void;
  onClose: () => void;
  onOpenPage: (id: string) => void;
  onSaveAsPage: () => void;
  onContinueInChat: () => void;
  onRaiseBudget: () => void;
  modelReady: boolean;
  onSetUpModel: ModelSetup;
  onOpenRun: (runID: string) => void;
  /** Der Agent dieses Auftrags wartet auf eine Freigabe: sie hier öffnen. */
  onReview?: (() => void) | undefined;
  onOpenProject: (id: string) => void;
}

/** Die Antwort bleibt auch nach dem Schließen des Auftrags direkt auf Home benutzbar. */
export function TaskAnswer({ answer, view, onSaveAsPage, onContinueInChat, writable = true }: { answer: string; view?: ReactNode; writable?: boolean } & Pick<TaskCardHandlers, "onSaveAsPage" | "onContinueInChat">) {
  return <>
    <div tabIndex={-1} className="task-answer-x" data-testid="home-task-answer">{view ?? <AgentText text={answer} />}</div>
    {writable && <span className="task-actions">
      <Button variant="secondary" label="Save as page" onClick={onSaveAsPage} />
      <Button variant="ghost" label="Continue in chat" onClick={onContinueInChat} />
    </span>}
  </>;
}

const WORKING = new Set(["understanding", "executing", "handedOff"]);

/** `bare`: aufgeklappt in der eigenen Zeile von „Needs you“. Dort steht der Wunsch schon als Überschrift, die Karte lässt ihn und ihren Rahmen weg. */
export function TaskCard({ card, projectName, bare, ...h }: { card: TaskCardView; bare?: boolean; projectName: (id: string) => string | undefined } & TaskCardHandlers) {
  const p = card.phase;
  if (bare) return <article className="task-bare" data-testid="home-task-card" data-phase={p} data-task-id={card.id} aria-label="Task card" aria-live="polite">
    <span className="t-desc" data-testid="home-task-head">{card.head}</span>
    <TaskPhase card={card} projectName={projectName} {...h} />
  </article>;
  const closable = p === "done" || p === "answered" || p === "fallback" || p === "undone";
  return (
    <article className="task-cardx" data-testid="home-task-card" data-phase={p} data-task-id={card.id} data-working={WORKING.has(p) ? "" : undefined} aria-label="Task card" aria-live="polite">
      <header className="head">
        {WORKING.has(p) || p === "question" || p === "proposal" ? <StatusCircle state={WORKING.has(p) ? "running" : "needs"} size={16} /> : null}
        <span className="grow" data-testid="home-task-head">{card.head}</span>
        {closable ? <button type="button" className="x-btn" aria-label="Put card away" onClick={h.onClose}><Icon name="close" size={16} /></button> : null}
      </header>
      <span className="input">{card.input}</span>
      <TaskPhase card={card} projectName={projectName} {...h} />
    </article>
  );
}

/** Was in der Phase zu sehen und zu tun ist: Plan, Frage, Vorschlag, Antwort oder Ergebnis samt Knöpfen. */
export function TaskPhase({ card, projectName, ...h }: { card: TaskCardView; projectName: (id: string) => string | undefined } & TaskCardHandlers) {
  const p = card.phase;
  return (
    <section className="phase" key={p} aria-label={p}>
    {p === "received" && card.waiting === "no model set up" ? (
      <ModelState context="task" ready={h.modelReady} onSetup={h.onSetUpModel} />
    ) : null}

    {p === "understanding" || p === "executing" ? (
      <span aria-label="Understanding" role="status" style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
        <Skeleton height={10} width="72%" />
        <Skeleton height={10} width="46%" index={1} />
      </span>
    ) : null}

    {card.plan.length > 0 && (p === "proposal" || p === "executing" || p === "question") ? (
      <ul className="task-tiles" aria-label="Plan">
        {card.plan.map((a) => (
          <li key={a.id} className="task-tile" data-blocked={a.blocked ? "" : undefined}>
            {a.applied ? <Icon name="check" size={14} /> : null}
            {a.label}
            {a.needsOK && !a.applied && !card.danger ? <span className="t-meta">· needs OK</span> : null}
            {a.blocked ? <span className="t-meta">· blocked</span> : null}
          </li>
        ))}
      </ul>
    ) : null}
    {/* Agenten-Graph: Schritte des vorgeschlagenen Plans nach Wellen */}
    {p === "proposal" || p === "question" ? card.plan.map((a) => (a.graph ? <PlanGraphSteps key={"g" + a.id} waves={a.graph} /> : null)) : null}

    {p === "question" && card.question ? (
      <>
        <AgentQuestion text={card.question.text} />
        {card.reviewSteps?.length ? <BasedShowMore items={card.reviewSteps} limit={3} noun="steps">
          {(steps) => <span className="task-review-steps">{steps.map((step) => (
            <BasedLinkRow key={step.id} label={step.title} meta={step.status} onClick={() => h.onOpenRun(step.id)}
              icon={<Icon name="forward" size={16} />} />
          ))}</span>}
        </BasedShowMore> : null}
        <QuestionChoices key={JSON.stringify([card.id, card.question])} taskID={card.id} question={card.question} projects={h.projects} onAnswer={h.onAnswer} />
        <span className="task-actions">
          {card.runID && !card.reviewSteps?.length ? <BasedButton label="Review work" onClick={() => h.onOpenRun(card.runID!)} /> : null}
          <Button variant="ghost" label="File as note" onClick={h.onFile} />
          <span className="t-desc">Ends the request and saves your message in Inbox.</span>
        </span>
      </>
    ) : null}

    {p === "proposal" ? (
      <>
        {card.reasons.length > 0 ? <ul className="task-reasons">{card.reasons.map((r) => <li key={r}>{r}</li>)}</ul> : null}
        <span className="task-actions">
          {card.canConfirm ? <BasedButton variant={card.danger ? "danger" : "primary"} label={card.confirmLabel} onClick={h.onConfirm} /> : null}
          {card.aboutBudget ? <Button variant="secondary" label="Raise budget" onClick={h.onRaiseBudget} /> : null}
          <Button variant="ghost" label={card.dismissLabel} onClick={h.onFile} />
        </span>
      </>
    ) : null}

    {p === "answered" && card.answer !== undefined ?
      <TaskAnswer answer={card.answer} view={h.answerView} onSaveAsPage={h.onSaveAsPage} onContinueInChat={h.onContinueInChat} /> : null}

    {p === "done" || p === "undone" || p === "handedOff" ? (
      <>
        {card.result ? <span className="task-tile" style={{ alignSelf: "flex-start" }}>{p === "done" ? <Icon name="check" size={14} /> : null}<span data-testid="home-task-result">{resultLine(card.result)}</span></span> : null}
        <span className="task-actions">
          {p === "done" && card.pageID ? <Button variant="secondary" label="Open page" onClick={() => h.onOpenPage(card.pageID!)} /> : null}
          {p === "done" && card.taskRowID ? <Button variant="secondary" label="Open task" onClick={() => h.onOpenPage(card.taskRowID!)} /> : null}
          {card.canUndo ? <Button variant="ghost" label="Undo" onClick={h.onUndo} /> : null}
          {h.onReview ? <Button variant="primary" label="Review request" onClick={h.onReview} /> : null}
          {card.runID ? <Button variant="secondary" label="Open agent" onClick={() => h.onOpenRun(card.runID!)} /> : null}
          {card.projectID && projectName(card.projectID) ? <Button variant="ghost" label={`Open ${projectName(card.projectID)}`} onClick={() => h.onOpenProject(card.projectID!)} /> : null}
        </span>
      </>
    ) : null}

    {p === "fallback" ? (
      <>
        <AgentText className="t-desc" testID="home-task-result" text={card.result ?? card.error ?? "Something went wrong."} />
        {card.result && card.error ? <span className="t-desc" data-testid="home-task-reason" style={{ overflowWrap: "anywhere" }}>Reason: {card.error}</span> : null}
        {h.retryBlocked ? <span className="t-desc" style={{ overflowWrap: "anywhere" }}>Retry blocked · {h.retryBlocked}</span>
          : <span className="task-actions"><BasedButton label="Try again" onClick={h.onRetry} /></span>}
      </>
    ) : null}
  </section>
  );
}
