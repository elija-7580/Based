// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { useMemo, useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import { taskCard } from "@based/brain/home";
import type { TasksRuntime } from "../tasks/runtime.js";
import { PlanGraphSteps } from "../tasks/PlanGraphSteps.js";
import { BasedButton, BasedDialog, BasedShowMore } from "@based/ui/astryx";
import { routeToHash, type Route } from "../shell/router.js";
import { liveActivity } from "./board.js";

const idle = { needsYou: "No decisions pending", running: "No active runs", queued: "Nothing queued" };

interface Props {
  snap: AgentSnapshot;
  now: number;
  onNavigate: (r: Route) => void;
  runner: Pick<TasksRuntime["runner"], "answer" | "confirm" | "dismiss">;
  readOnly: boolean;
}

export function AgentOverview({ snap, now, onNavigate, runner, readOnly }: Props) {
  const [review, setReview] = useState<string>();
  const task = review ? snap.tasks.find((t) => t.id === review) : undefined;
  const groups = useMemo(() => liveActivity(snap, now), [snap, now]);
  return (
    <section className="agent-overview" aria-label="Agent overview" data-testid="agent-overview">
      <div className="agent-overview-head">
        <h2 className="t-section">{groups.some(group => group.items.length) ? "Overview" : "All agents"}</h2>
        <BasedButton label="All runs" keys="7" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "runs" })} />
      </div>
      {groups.some(group => group.items.length) ? <div className="agent-live">
        {groups.map(({ label, id, items }) => (
          <section key={id} className="agent-lane" aria-label={label} data-status={id}>
            <h3 className="t-label"><span className={"dot" + (!items.length ? "" : id === "needsYou" ? " error-dot" : id === "running" ? " agent" : " team-dot-queued")} />{label}<span className="t-meta">{items.length}</span></h3>
            {!items.length ? <span className="t-desc">{idle[id]}</span> : null}
            <BasedShowMore<(typeof items)[number]> items={items} limit={3} noun="items">
              {(shown) => shown.map((item) => {
                if (item.kind === "task") return (
                  <article key={"task:" + item.taskID} className="agent-live-run">
                    <span className="t-meta">{item.agent} · {item.state}</span>
                    <strong>{item.title}</strong>
                    {item.preview ? <span className="t-desc">{item.preview}</span> : null}
                    <BasedButton label={item.status === "needsYou" ? "Review" : "Details"} ariaLabel={"Open request " + item.title} onClick={() => setReview(item.taskID)} />
                  </article>
                );
                const route: Route = item.kind === "request" ? { name: "notifications", request: item.runID } : { name: "agent", id: item.runID };
                return (
                  <a key={item.runID} href={"#" + routeToHash(route)} className="agent-live-run" title={[item.title, item.preview].filter(Boolean).join(" · ")}
                    onClick={(e) => { e.preventDefault(); onNavigate(route); }}>
                    <span className="t-meta">{item.agent} · {item.state}</span>
                    <strong>{item.title}</strong>
                    {item.preview ? <span className="t-desc">{item.preview}</span> : null}
                  </a>
                );
              })}
            </BasedShowMore>
          </section>
        ))}
      </div> : null}
      {task ? <Review key={task.id} snap={snap} task={task} runner={runner} readOnly={readOnly} onClose={() => setReview(undefined)}
        onSettings={() => { setReview(undefined); onNavigate({ name: "settings", page: "agents" }); }} /> : null}

    </section>
  );
}

function Review({ snap, task, runner, readOnly, onClose, onSettings }: Pick<Props, "snap" | "runner" | "readOnly"> & {
  task: AgentSnapshot["tasks"][number]; onClose: () => void; onSettings: () => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const card = taskCard(task, snap.runs, (id) => snap.projects.find((p) => p.id === id)?.name);
  const decide = async (action: () => Promise<void>) => {
    if (busy || readOnly) return;
    setBusy(true);
    setError(undefined);
    try { await action(); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  const proposal = card.phase === "proposal";
  const question = card.phase === "question" ? card.question : undefined;
  return (
    <BasedDialog open title={card.head} onClose={onClose} busy={busy} testID="agent-request">
      <div className="agent-request">
        <p>{card.input}</p>
        {card.plan.map((step) => <div key={step.id}>
          {step.label}{step.blocked ? " · blocked" : step.applied ? " · done" : step.needsOK ? " · needs OK" : ""}
          {step.graph ? <PlanGraphSteps waves={step.graph} /> : null}
        </div>)}
        {proposal ? card.reasons.map((reason, i) => <p key={i} className="t-desc">{reason}</p>) : null}
        {question ? <strong>{question.text}</strong> : null}
        {card.result || card.error || card.answer ? <p>{card.answer ?? card.error ?? card.result}</p> : null}
        {readOnly ? <p className="t-desc">Read-only workspace</p> : null}
        {error ? <p role="alert">{error}</p> : null}
        <div className="agent-request-actions">
          {card.waiting === "no model set up" || (proposal && card.aboutBudget) ? <BasedButton label="Agents & AI" onClick={onSettings} /> : null}
          {!readOnly && (proposal || question) ? <BasedButton label="File as note" variant="ghost" disabled={busy} onClick={() => void decide(() => runner.dismiss(task.id))} /> : null}
          {!readOnly && question ? question.options.map((o) => <BasedButton key={o} label={o} disabled={busy} onClick={() => void decide(() => runner.answer(task.id, o))} />) : null}
          {!readOnly && proposal && card.canConfirm ? <BasedButton label="Go ahead" variant="primary" disabled={busy} onClick={() => void decide(() => runner.confirm(task.id))} /> : null}
        </div>
      </div>
    </BasedDialog>
  );
}
