// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Ein Auftrag an den Hauptagenten mit Rückfrage, Vorschlag und Ergebnis: im Chat eines Projekts und im Gespräch mit dem
// Hauptagenten (MainConversation.tsx) dieselben Entscheidungen wie auf Home.
import { Fragment, useMemo, useState } from "react";
import { AttachedDocuments, attachedDocuments } from "./AttachedDocuments.js";
import { AcceptanceChecks } from "../team/AcceptanceChecks.js";
import { CONVERSATION_RESULT_CHARS, hasPartResult, isProjectTurn, isRunFinished, runAnswer, taskRetryBlock, type TaskRunner } from "@based/brain";
import { taskCard } from "@based/brain/home";
import { circleOf, StatusCircle } from "@based/ui";
import { BasedButton, BasedLinkRow } from "@based/ui/astryx";
import { QuestionChoices } from "../components/QuestionChoices.js";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { WrittenPages } from "../home/WrittenPages.js";
import { useRunEvents } from "../home/hooks.js";
import { askingAgent, RunApproval } from "../home/RunApproval.js";
import { Icon } from "../icons.js";
import { relative } from "../shell/format.js";
import type { Route } from "../shell/router.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";
import { tasksRuntime } from "../tasks/runtime.js";
import { statusLabel } from "../team/model.js";
import { ProjectStep } from "./ProjectStep.js";
import type { StoreClient } from "../worker/client.js";
import { ArtifactText } from "./ArtifactWorkspace.js";
import { AnswerReply } from "./AnswerBlock.js";
import { formReply } from "./formReply.js";
import { projectFollowUp, type projectThread } from "./projectThread.js";

type Entry = ReturnType<typeof projectThread>[number];
type Run = Entry["runs"][number];

function ProjectOutput({ client, run: { data } }: { client: StoreClient; run: Run }) {
  // Early project turns stored only 280 characters, squad members 2,000. Never revive a stopped attempt from its transcript.
  const { status, result = "" } = data;
  const clipped = status === "done" && (!result || [280, 2_000, CONVERSATION_RESULT_CHARS].includes(result.length));
  // On retry the previous chatID can still be present until the runner starts a fresh transcript.
  const live = status === "running" && !data.retryCount && !data.autoRetries;
  const events = useRunEvents(client, live || clipped ? data.chatID : undefined, !live);
  // The runner includes text before a tool call in the saved prefix. Extend only the matching answer.
  const answer = runAnswer(clipped ? events.filter(e => e.type !== "toolResult") : events, result || undefined);
  const text = answer && (live || answer.startsWith(result)) ? answer : result;
  if (!text) return null;
  if (status === "needsYou" && !data.approval) return <AgentQuestion text={text} />;
  return status === "done"
    ? <ArtifactText text={text} render={s => <AgentText text={s} className="thread-result" />} />
    : <AgentText text={text} className="thread-result" incomplete />;
}

function ProjectApproval({ client, run, onNavigate }: { client: StoreClient; run: Run; onNavigate: (r: Route) => void }) {
  const [error, setError] = useState<string>();
  const snap = client.getState().agents, rt = tasksRuntime(client), held = run.data.approval;
  const approval = held && rt.getState().approvals.find(a => a.runID === run.id && a.callID === held.callID);
  if (!snap || !approval) return <p className="t-desc" role="status">Waiting for the current request to sync.</p>;
  return <>
    <RunApproval client={client} snap={snap} run={run} approval={approval} agents={rt.agents} onNavigate={onNavigate} onError={setError} />
    {error && <p role="alert" className="t-desc">{error}</p>}
  </>;
}

function RequestHistory({ request }: { request: NonNullable<Entry["request"]> }) {
  const [open, setOpen] = useState(false);
  const log = request.data.log;
  if (log.length < 2) return null;
  return <>
    <BasedLinkRow label="Request history" expanded={open} icon={<Icon name={open ? "down" : "right"} size={16} />}
      onClick={() => setOpen(!open)} />
    {open && <ol className="t-desc" aria-label="Request history">
      {log.map(({ at, text }, i) => <li key={i}>{text} · {relative(new Date((at + 978_307_200) * 1000))}</li>)}
    </ol>}
  </>;
}

export function RequestEntry({ entry, client, runner, projectName, writable, disabled, busy, act, onNavigate }: {
  entry: Entry; client: StoreClient; runner: Pick<TaskRunner, "answer" | "confirm" | "dismiss" | "retry" | "undo">; projectName: (id: string) => string | undefined;
  writable: boolean; disabled: boolean; busy: boolean; act: (id: string, action: () => Promise<unknown>) => unknown; onNavigate: (r: Route) => void;
}) {
  const { key, request, runs, updatedAt, needsYou, status, teamResult } = entry;
  const card = request && taskCard(request, runs, projectName);
  const said = card && (card.answer || card.result || card.error);
  const deciding = card?.phase === "question" || card?.phase === "proposal";
  const lead = !request && runs[0] && isProjectTurn(runs[0].data) ? runs[0] : undefined;
  const input = card?.input ?? (lead && (lead.data.instructions || lead.data.title || lead.name));
  const attachments = useMemo(() => input ? attachedDocuments(input) : undefined, [input]);
  const snap = runs.length ? client.getState().agents : undefined;
  const project = lead?.data.projectID && projectName(lead.data.projectID);
  const projectID = lead?.data.projectID ?? request?.data.projectID;
  const uncertain = runs.some(r => r.data.pendingEffect);
  const target = projectID && writable && !uncertain && projectFollowUp([entry], projectID);
  const original = target && snap?.runs.find(r => r.id === target.replyTo);
  const name = projectID && projectName(projectID);
  const reply = target && original && name && projectID && snap && original.data.status === "done"
    ? formReply(client, original, snap.runs, { ...target, id: projectID, name }) : undefined;
  const actor = lead && askingAgent(lead, snap);
  const delegated = !!lead && (runs.length > 1 || !!lead.data.squadPartIDs?.length);
  const retryBlocked = request?.data.state === "failed" && (taskRetryBlock(request.data)
    || (uncertain ? "Check the outcome of the external action before starting another task." : undefined));
  const canStop = runs.some(r => !isRunFinished(r.data.status));
  return <article className="thread-entry" data-object={request ? "task:" + request.id : key} data-status={status ?? request?.data.state ?? runs[0]?.data.status} data-needs={needsYou || undefined} aria-busy={busy}>
    <div className="thread-meta t-meta">
      <span>{card ? [card.head, name].filter(Boolean).join(" · ") : (lead ? project && project !== actor ? actor + " · " + project : actor : needsYou ? "Needs your input" : "Agent update")}</span>
      <span>{relative(new Date((updatedAt + 978_307_200) * 1000))}</span>
    </div>
    {input && <p className="thread-input"><MentionText text={attachments?.caption ?? input} /></p>}
    {attachments && <AttachedDocuments files={attachments.files} />}
    {request && <RequestHistory key={request.id} request={request} />}
    {card && deciding && <>
      {card.plan.map((step) => <div key={step.id} className={card.danger ? undefined : "t-desc"}>{step.label}{step.blocked && " · Blocked"}
        {step.graph && <PlanGraphSteps waves={step.graph} />}</div>)}
      {card.reasons.map((reason, i) => <p key={i} className="t-desc">{reason}</p>)}
    </>}
    {runs.map(run => {
      const { id, name, data } = run;
      const missing = lead && data.squadPart && data.status === "done" && !hasPartResult(data);
      const shown = missing ? "failed" : lead === run && status ? status : data.status;
      const label = run === lead ? "Open run" : data.title || name;
      const stop = lead ? run === lead && canStop
        : !data.external && data.kind !== "request" && !isRunFinished(data.status);
      return <Fragment key={id}>
        <BasedLinkRow label={run !== lead && data.kind !== "request" ? askingAgent(run, snap) + " · " + label : label}
          meta={data.paused && shown === "queued" ? "Paused" : statusLabel(shown)}
          icon={<StatusCircle state={circleOf(shown)} size={16} />}
          onClick={() => onNavigate(data.kind === "request" ? { name: "notifications", request: id } : { name: "agent", id })} />
        {writable && stop && <div className="thread-actions">
          <BasedButton label="Stop" variant="secondary" disabled={disabled} onClick={() => act(id, () => tasksRuntime(client).stopRun(id))} />
        </div>}
        {data.deviceID && (!lead || data.status !== "queued" || data.paused) && <p className="t-meta">Assigned to {data.deviceID}</p>}
        {data.pendingEffect && <p className="t-desc" role="status">
          {!isRunFinished(data.status) && "Waiting for confirmation of the external action. "}Check the outcome before trying again.
        </p>}
        {data.squadQuestion?.answer !== undefined && <div className="thread-input">
          <strong>{data.squadQuestion.text}</strong>
          <p>Your answer · {data.squadQuestion.answer}</p>
        </div>}
        {missing && <p className="t-desc">No confirmed findings. Open this step to review the transcript.</p>}
        {lead && !missing && !teamResult && data.status !== "queued" && !(data.status === "needsYou" && data.squadQuestion)
          && !(run === lead && delegated && data.status === "done") && <AnswerReply.Provider value={lead === run ? reply : undefined}><ProjectOutput client={client} run={run} /></AnswerReply.Provider>}
        {lead && !data.pendingEffect && <ProjectStep {...{ run, client, writable, disabled, act }} />}
        {writable && !disabled && !data.pendingEffect && data.status === "needsYou" && data.approval &&
          <ProjectApproval key={JSON.stringify(data.approval)} client={client} run={run} onNavigate={onNavigate} />}
        {writable && data.planID && <AcceptanceChecks client={client} planID={data.planID} runID={id} />}
      </Fragment>;
    })}
    {teamResult && <AnswerReply.Provider value={reply}><ArtifactText text={teamResult} render={text => <AgentText text={text} className="thread-result" />} /></AnswerReply.Provider>}
    {delegated && status === "running" && !canStop && <p className="t-desc" role="status">Waiting for the remaining results to sync.</p>}
    <div className="thread-actions">
      {runs.map((run) => isRunFinished(run.data.status) ? <WrittenPages key={run.id} client={client} run={run} skip={run.data.taskRowID} onOpen={(id) => onNavigate({ name: "page", id })} /> : null)}
    </div>
    {card && <>
      {request?.data.state === "done" && (card.answer || card.result)
        ? <AnswerReply.Provider value={reply}><ArtifactText text={card.answer || card.result!} render={text => <AgentText text={text} className="thread-result" />} /></AnswerReply.Provider>
        : said && !(card.phase === "question" && card.question?.text.includes(said)) && <AgentText text={said} className="thread-result" />}
      {request?.data.goalReview?.state === "complete" && <AgentText text={request.data.goalReview.text} className="thread-result" />}
      {card.question && card.phase === "question" && <AgentQuestion text={card.question.text} />}
      {writable && !uncertain && card.phase === "question" && card.question && <QuestionChoices key={JSON.stringify([card.id, card.question])} taskID={card.id} question={card.question}
        projects={card.question.clarification?.allowProject ? client.getState().agents?.projects : undefined} disabled={disabled}
        onAnswer={(o, context) => act(card.id, () => context ? runner.answer(card.id, o, context) : runner.answer(card.id, o))} />}
      {writable && <div className="thread-actions">
        {!uncertain && card.phase === "proposal" && card.canConfirm && <BasedButton label={card.confirmLabel} variant={card.danger ? "danger" : "secondary"} disabled={disabled} onClick={() => act(card.id, () => runner.confirm(card.id))} />}
        {!uncertain && deciding && <BasedButton label={card.dismissLabel} variant="ghost" disabled={disabled} onClick={() => act(card.id, () => runner.dismiss(card.id))} />}
        {retryBlocked && <p className="t-desc" role="status">{retryBlocked}</p>}
        {request?.data.state === "failed" && !retryBlocked && <BasedButton label="Retry" disabled={disabled} onClick={() => act(card.id, () => runner.retry(card.id))} />}
        {!uncertain && card.canUndo && <BasedButton label="Undo" variant="ghost" disabled={disabled} onClick={() => act(card.id, () => runner.undo(card.id))} />}
      </div>}
      {card.pageID && <BasedButton label="Open page" variant="ghost" onClick={() => onNavigate({ name: "page", id: card.pageID! })} />}
    </>}
  </article>;
}
