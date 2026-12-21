// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Projekte als Bild (Elija, 21.12.2026: „keinen Chat zum Scrollen“). Jedes Projekt ist eine Fläche mit Fortschritt und
// einer Linie aus Schritten. Eine Anfrage an den Main Agent öffnet sich in ihrem Projekt als Ablauf aus vier Stationen;
// die Station, an der es gerade steht, ist groß und trägt Frage, Vorschlag oder Ergebnis samt Knöpfen.
import { useMemo, useState } from "react";
import type { AgentSnapshot } from "@based/brain";
import type { TaskCardView } from "@based/brain/home";
import { BasedButton, BasedEmpty, BasedIconButton, BasedLinkRow, BasedRing, BasedStep } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { NewProject } from "./NewProject.js";
import { lineSteps, projectMap, type MapProject, type MapStep } from "./projectMap.js";
import { TaskPhase, type TaskCardHandlers } from "./TaskCard.js";
import "./projectMap.css";

const STATUS: Record<MapProject["status"], string> = { needs: "Needs you", running: "Working", queued: "Queued", ready: "Ready", paused: "Paused", done: "Done" };
/** So viele Schritte stehen auf der Linie eines Projekts; der Rest ist einen Klick entfernt. */
const LINE = 4;

const Step = ({ step, onOpen }: { step: MapStep; onOpen: () => void }) => <BasedStep title={step.title} who={step.who} state={step.state} onClick={onOpen} testID="map-step"
  icon={step.state === "done" ? <Icon name="check" size={14} /> : step.state === "failed" ? <Icon name="close" size={14} /> : null} />;

/** Eine Anfrage als Ablauf. Es gibt keinen Verlauf: die nächste Anfrage ersetzt diese, fertige werden Schritte der Linie. */
export function RequestFlow({ card, work, projectName, testID, ...h }: {
  card: TaskCardView; work: MapStep[]; projectName: (id: string) => string | undefined; testID: string;
} & TaskCardHandlers) {
  const p = card.phase;
  const at = p === "received" || p === "understanding" || p === "question" || p === "proposal" ? 1 : p === "executing" || p === "handedOff" ? 2 : 3;
  const closable = at === 3;
  const stages = [
    { name: "You asked", body: <p className="flow-input">{card.input}</p> },
    { name: "Plan", body: card.plan.length ? <ul className="flow-mini">{card.plan.slice(0, 3).map((a) => <li key={a.id}>{a.label}</li>)}{card.plan.length > 3 ? <li>{card.plan.length - 3} more</li> : null}</ul> : null },
    { name: "Work", body: work.length ? <ul className="flow-mini">{work.slice(0, 4).map((s) => <li key={s.id}>
      <Step step={s} onOpen={() => { if (s.runID) h.onOpenRun(s.runID); }} />
    </li>)}</ul> : null },
    { name: "Result", body: null },
  ];
  return <article className="request-flow" data-testid={testID} data-phase={p} data-task-id={card.id} aria-label="Task card" aria-live="polite">
    <ol className="flow-stages" data-at={at}>
      {stages.map((s, i) => <li key={s.name} className="flow-stage" data-state={i < at ? "done" : i === at ? "now" : "next"} data-phase={i === at ? p : undefined} {...(i === at ? { "aria-current": "step" as const } : {})}>
        <span className="flow-dot" aria-hidden="true">{i < at || (i === at && at === 3 && p !== "fallback") ? <Icon name="check" size={14} /> : null}</span>
        <span className="flow-name t-meta">{s.name}</span>
        {i === at ? <div className="flow-now">
          <span className="flow-head"><strong data-testid="home-task-head">{card.head}</strong>
            {closable ? <BasedIconButton label="Put card away" icon={<Icon name="close" size={16} />} onClick={h.onClose} /> : null}</span>
          {i === 2 ? s.body : null}
          <TaskPhase card={card} projectName={projectName} {...h} />
        </div> : i < at ? s.body : null}
      </li>)}
    </ol>
  </article>;
}

export function ProjectMap({ client, snap, now, writable, selected, request, onNavigate, onStep }: {
  client: StoreClient; snap: AgentSnapshot; now: number; writable: boolean; selected: string;
  request?: { id: string; projectID?: string | undefined; view: (work: MapStep[]) => React.ReactNode } | undefined;
  onNavigate: (r: Route) => void; onStep: (step: MapStep) => void;
}) {
  const [adding, setAdding] = useState(false);
  const minute = Math.floor(now / 60_000);
  const map = useMemo(() => projectMap(snap, now, request?.id), [snap, minute, request?.id]);
  const work = useMemo(() => request ? projectMap({ ...snap, tasks: [], runs: snap.runs.filter((r) => r.data.taskID === request.id) }, now).flatMap((p) => p.steps) : [], [snap, minute, request?.id]);
  const home = request && (map.find((p) => p.id === (request.projectID ?? "")) ?? { id: "", name: "No project", goal: "", status: "ready" as const, steps: [], done: 0, total: 0, atMs: now });
  const rows = home ? [home, ...map.filter((p) => p !== home)] : map;
  return <section className="project-map" aria-label="Projects" data-testid="home-flow">
    <header className="map-head">
      <h2 className="t-section">Projects</h2>
      <BasedButton label="All projects" variant="ghost" onClick={() => onNavigate({ name: "team", tab: "projects" })} />
      {writable ? <BasedButton label="New project" variant="ghost" icon={<Icon name="plus" size={16} />} onClick={() => setAdding(true)} /> : null}
    </header>
    {rows.length ? <ul className="map-grid">
      {rows.map((p) => {
        const open = p === home;
        // Neben einer offenen Anfrage zeigen die anderen Projekte nur, wo sie stehen: alles bleibt ohne Rollen im Blick.
        const steps = home && !open ? [] : lineSteps(p.steps, LINE), rest = home && !open ? 0 : p.steps.length - steps.length;
        return <li key={p.id || "none"} className="map-project" data-status={p.status} data-open={open ? "" : undefined} data-current={p.id && p.id === selected ? "" : undefined} data-testid="home-project">
          <header>
            {p.total || p.id ? <BasedRing done={p.done} total={p.total} /> : null}
            <div className="map-title">
              {p.id ? <BasedLinkRow label={p.name} meta={STATUS[p.status]} onClick={() => onNavigate({ name: "project", id: p.id })} />
                : <strong className="t-label">{p.name}</strong>}
              {p.goal && (!home || open) ? <span className="t-desc map-goal">{p.goal}</span> : null}
            </div>
          </header>
          {open ? request!.view(work) : null}
          {steps.length ? <ol className="map-line" aria-label={`Steps in ${p.name}`}>
            {steps.map((s) => <li key={s.id} data-state={s.state}><Step step={s} onOpen={() => onStep(s)} /></li>)}
          </ol> : home ? null : <p className="t-desc map-none">No steps yet. Choose this project below and say what comes first.</p>}
          {rest > 0 ? <BasedButton label={`${rest} more`} ariaLabel={`${rest} more steps in ${p.name}`} variant="ghost" onClick={() => onNavigate(p.id ? { name: "project", id: p.id } : { name: "team", tab: "runs" })} /> : null}
        </li>;
      })}
    </ul> : <BasedEmpty title="No projects yet" description="Create one, or tell the main agent below what you want to get done."
      {...(writable ? { action: { label: "New project", onClick: () => setAdding(true) } } : {})} />}
    {adding ? <NewProject client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null}
  </section>;
}
