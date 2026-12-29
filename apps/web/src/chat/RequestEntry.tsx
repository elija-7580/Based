// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Auftrag an den Hauptagenten mit Rückfrage, Vorschlag und Ergebnis: im Chat eines Projekts und im Gespräch mit dem
// Hauptagenten (MainConversation.tsx) dieselben Entscheidungen wie auf Home.
import { Fragment } from "react";
import { AcceptanceChecks } from "../team/AcceptanceChecks.js";
import { isRunFinished, type TaskRunner } from "@based/brain";
import { taskCard } from "@based/brain/home";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { QuestionChoices } from "../components/QuestionChoices.js";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { WrittenPages } from "../home/WrittenPages.js";
import { Icon } from "../icons.js";
import { relative } from "../shell/format.js";
import type { Route } from "../shell/router.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";
import type { StoreClient } from "../worker/client.js";
import { ArtifactText } from "./ArtifactWorkspace.js";
import type { projectThread } from "./projectThread.js";

export function RequestEntry({ entry: { request, runs, updatedAt, needsYou }, client, runner, projectName, writable, disabled, busy, act, onNavigate }: {
  entry: ReturnType<typeof projectThread>[number]; client: StoreClient; runner: Pick<TaskRunner, "answer" | "confirm" | "dismiss" | "retry" | "undo">; projectName: (id: string) => string | undefined;
  writable: boolean; disabled: boolean; busy: boolean; act: (id: string, action: () => Promise<unknown>) => void; onNavigate: (r: Route) => void;
}) {
  const card = request && taskCard(request, runs, projectName);
  const said = card && (card.answer || card.result || card.error);
  const deciding = card?.phase === "question" || card?.phase === "proposal";
  return <article className="thread-entry" data-needs={needsYou || undefined} aria-busy={busy}>
    <div className="thread-meta t-meta">
      <span>{card?.head ?? (needsYou ? "Needs your input" : "Agent update")}</span>
      <span>{relative(new Date((updatedAt + 978_307_200) * 1000))}</span>
    </div>
    {card && <p className="thread-input"><MentionText text={card.input} /></p>}
    {card && deciding && <>
      {card.plan.map((step) => <div key={step.id} className={card.danger ? undefined : "t-desc"}>{step.label}{step.blocked && " · Blocked"}
        {step.graph && <PlanGraphSteps waves={step.graph} />}</div>)}
      {card.reasons.map((reason, i) => <p key={i} className="t-desc">{reason}</p>)}
    </>}
    {runs.map(({ id, name, data }) => <Fragment key={id}>
      <BasedLinkRow label={data.title || name}
        meta={data.status === "needsYou" ? "Review" : data.status}
        icon={<Icon name={data.status === "needsYou" ? "back" : "forward"} size={16} />}
        onClick={() => onNavigate(data.kind === "request" ? { name: "notifications", request: id } : { name: "agent", id })} />
      {writable && data.planID && <AcceptanceChecks client={client} planID={data.planID} runID={id} />}
    </Fragment>)}
    <div className="thread-actions">
      {runs.map((run) => isRunFinished(run.data.status) ? <WrittenPages key={run.id} client={client} run={run} skip={run.data.taskRowID} onOpen={(id) => onNavigate({ name: "page", id })} /> : null)}
    </div>
    {card && <>
      {request?.data.state === "done" && (card.answer || card.result)
        ? <ArtifactText text={card.answer || card.result!} render={text => <AgentText text={text} className="thread-result" />} />
        : said && !(card.phase === "question" && card.question?.text.includes(said)) && <AgentText text={said} className="thread-result" />}
      {request?.data.goalReview?.state === "complete" && <AgentText text={request.data.goalReview.text} className="thread-result" />}
      {card.question && card.phase === "question" && <AgentQuestion text={card.question.text} />}
      {writable && card.phase === "question" && card.question && <QuestionChoices key={JSON.stringify([card.id, card.question])} question={card.question}
        projects={card.question.clarification?.allowProject ? client.getState().agents?.projects : undefined} disabled={disabled}
        onAnswer={(o, context) => act(card.id, () => context ? runner.answer(card.id, o, context) : runner.answer(card.id, o))} />}
      {writable && <div className="thread-actions">
        {card.phase === "proposal" && card.canConfirm && <BasedButton label={card.confirmLabel} variant={card.danger ? "danger" : "secondary"} disabled={disabled} onClick={() => act(card.id, () => runner.confirm(card.id))} />}
        {deciding && <BasedButton label={card.dismissLabel} variant="ghost" disabled={disabled} onClick={() => act(card.id, () => runner.dismiss(card.id))} />}
        {request?.data.state === "failed" && <BasedButton label="Retry" disabled={disabled} onClick={() => act(card.id, () => runner.retry(card.id))} />}
        {card.canUndo && <BasedButton label="Undo" variant="ghost" disabled={disabled} onClick={() => act(card.id, () => runner.undo(card.id))} />}
      </div>}
      {card.pageID && <BasedButton label="Open page" variant="ghost" onClick={() => onNavigate({ name: "page", id: card.pageID! })} />}
    </>}
  </article>;
}
