// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { dependencyEdge, hasPartResult, INCOMPLETE_ANSWER, NO_RESULT, reviewHold, runDependencies, runsByID, type Rec, type RunData } from "@based/brain";
import { pastedSecret } from "@based/brain/secrets";
import { BasedButton, BasedField, BasedPicker } from "@based/ui/astryx";
import { useState } from "react";
import { AgentQuestion } from "../components/AgentText.js";
import { RunWait } from "../home/RunWait.js";
import { composerDraft } from "../shell/composerDraft.js";
import { reviewRun } from "../team/runReview.js";
import type { StoreClient } from "../worker/client.js";

type StepProps = {
  run: Rec<RunData>;
  client: StoreClient;
  writable: boolean;
  disabled: boolean;
  act: (id: string, action: () => Promise<unknown>) => void;
};

function Clarification({ client, run, disabled, act, writable }: StepProps) {
  const { projectID, parentID, squadQuestion: question } = run.data;
  const draft = composerDraft(JSON.stringify(["team-question", projectID, parentID, run.id, question?.id]));
  const [answer, setAnswer] = useState(draft.read);
  if (!projectID || !parentID || !question || question.answer !== undefined) return null;
  const error = answer.length > 2000 ? "Use up to 2,000 characters."
    : pastedSecret(answer) ? "Remove the key before sending." : undefined;
  const submit = () => {
    if (disabled || !writable || !answer.trim() || error) return;
    const at = draft.revision();
    act(run.id, async () => {
      await client.agents({ op: "answerTeamQuestion", projectID, leadID: parentID, partID: run.id, questionID: question.id, answer });
      draft.acknowledge(answer, at);
    });
  };
  return <>
    <AgentQuestion text={question.text} />
    {writable && <div className="thread-actions">
      <BasedField label="Your answer" value={answer} disabled={disabled} onEnter={submit}
        onChange={value => { setAnswer(value); if (!pastedSecret(value)) draft.write(value); }} {...(error && { error })} />
      <BasedButton label="Send answer" disabled={disabled || !answer.trim() || !!error} onClick={submit} />
    </div>}
  </>;
}

/** Queue controls and factual questions share a run, never an approval action. */
export function ProjectStep(props: StepProps) {
  const { run, client, writable, disabled, act } = props;
  const { id, data: d } = run;
  if (d.status === "needsYou" && d.squadQuestion && !d.approval)
    return <Clarification {...props} key={d.squadQuestion.id} />;
  if (d.status === "queued") {
    const change = (patch: Pick<RunData, "paused" | "priority">) => act(id, () =>
      client.agents({ op: "setRunQueue", id, patch, attempt: d.retryCount ?? 0, revision: d.queueRevision ?? 0 }));
    const group = d.dependsOn?.length ? client.getState().agents?.runs ?? [] : [];
    const byID = runsByID(group);
    const waiting = runDependencies(d, byID).flatMap(dep => {
      const prior = group.find(r => r.id === dep && r.data.projectID === d.projectID && r.data.parentID === d.parentID
        && (!d.squadPart || (r.data.squadPart && r.data.squadID === d.squadID)));
      return prior?.data.status === "done" && dependencyEdge(d, dep, byID) === "ready" && (!d.squadPart || hasPartResult(prior.data)) ? [] : [prior?.data.title || "an earlier step"];
    });
    const held = reviewHold(d, byID);
    return <>
      {waiting.length && !d.paused ? <p role="status" className="t-desc">Waiting for {waiting.join(", ")}.{held && ` ${held}`}</p>
        : <RunWait run={d} now={Date.now()} />}
      {writable && !d.external && !d.captureIdea && <div className="thread-actions">
        <BasedButton label={d.paused ? "Resume" : "Pause"} disabled={disabled} onClick={() => change({ paused: !d.paused })} />
        <BasedPicker label="Priority" disabled={disabled} value={d.priority ?? "normal"}
          options={[{ id: "high", label: "High" }, { id: "normal", label: "Normal" }, { id: "low", label: "Low" }]}
          onChange={priority => { if (priority === "low" || priority === "normal" || priority === "high") change({ priority }); }} />
      </div>}
    </>;
  }
  if (!writable || (d.status !== "failed" && d.status !== "cancelled")) return null;
  const retry = reviewRun(client.getState().agents, id);
  const incomplete = d.result === INCOMPLETE_ANSWER || d.result === NO_RESULT;
  return retry?.retry ? <div className="thread-actions">
    <BasedButton label={incomplete ? "Continue answer" : "Retry"} disabled={disabled}
      onClick={() => act(id, () => client.agents({ op: "retryRun", id, attempt: retry.attempt }))} />
  </div> : retry?.blocked ? <p className="t-desc">{retry.blocked}</p> : null;
}
