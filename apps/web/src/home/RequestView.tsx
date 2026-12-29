// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Eine Anfrage an den Main Agent auf der Bühne von Home (Elija, 22.12.2026: „kein Chat zum Scrollen“, Einbettung wie
// bei Amie). Was man geschrieben hat, ist die Überschrift; darunter der Verlauf als Punkte mit Zeit und, mitten darin,
// die Karte, an der man etwas tun kann. Die nächste Anfrage ersetzt diese; fertige stehen als Schritt im Projekt.
import { AgentText, TaskText } from "../components/AgentText.js";
import type { AgentSnapshot, Rec, RunData } from "@based/brain";
import { toMs } from "@based/brain";
import type { TaskCardView } from "@based/brain/home";
import { BasedButton, BasedEmbed, BasedIconButton, BasedMoment, STEP_LABEL } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import type { StoreClient } from "../worker/client.js";
import { clock } from "./hooks.js";
import type { MapStep } from "./mapSteps.js";
import { RunResultPage } from "./RunResultPage.js";
import { TaskPhase, type TaskCardHandlers } from "./TaskCard.js";
import { Mark } from "./WorkStage.js";

const CARD: Record<TaskCardView["phase"], { title: string; icon: IconName; tone?: "needs" | "danger" } | undefined> = {
  received: { title: "Waiting to start", icon: "agent" }, understanding: { title: "Reading your request", icon: "agent" },
  question: { title: "One question", icon: "ask", tone: "needs" }, proposal: { title: "Plan to approve", icon: "perm", tone: "needs" },
  executing: { title: "Working on it", icon: "agent" }, handedOff: { title: "With your agents", icon: "agent" },
  answered: { title: "Answer", icon: "auto" }, done: { title: "Done", icon: "check" }, undone: { title: "Undone", icon: "restore" },
  fallback: { title: "Could not finish", icon: "stop", tone: "danger" },
};

export function RequestView({ card, asked, work, projectName, testID, ...h }: {
  card: TaskCardView; asked: number; work: readonly MapStep[]; projectName: (id: string) => string | undefined; testID: string;
} & TaskCardHandlers) {
  const p = card.phase, look = CARD[p] ?? { title: card.head, icon: "agent" as const };
  const closable = p === "done" || p === "answered" || p === "fallback" || p === "undone";
  // A finished or handed-off card already links to the project in its actions.
  const hasProjectAction = p === "done" || p === "undone" || p === "handedOff";
  const project = !hasProjectAction && card.projectID ? projectName(card.projectID) : undefined;
  return <article className="stage-item request-view" data-testid={testID} data-phase={p} data-task-id={card.id} aria-label="Task card" aria-live="polite">
    <header><h2 className="stage-title">{card.input}</h2>
      <p className="t-desc stage-sub"><span data-testid="home-task-head">{card.head}</span>{project ?
        <BasedButton variant="ghost" label={project} ariaLabel={`Open project ${project}`} onClick={() => h.onOpenProject(card.projectID!)} /> : null}</p></header>
    <ol className="stage-moments">
      <BasedMoment state="done" title="You asked" time={clock(asked)} />
      {work.map((s) => <BasedMoment key={s.id} state={s.state} title={s.title} who={s.who} time={s.state === "queued" ? "Next" : clock(s.atMs)}
        onClick={s.runID ? () => h.onOpenRun(s.runID!) : undefined} testID="request-step" />)}
    </ol>
    <BasedEmbed icon={<Icon name={look.icon} size={16} />} title={look.title} tone={look.tone}
      aside={closable ? <BasedIconButton label="Put card away" icon={<Icon name="close" size={16} />} onClick={h.onClose} /> : undefined}>
      <TaskPhase card={card} projectName={projectName} {...h} />
    </BasedEmbed>
  </article>;
}

/** Ein Schritt an Ort und Stelle: wer, wann, was herauskam. Die ganze Aufzeichnung steht hinter „Open run“. */
export function StepView({ step, snap, client, readOnly, onClose, onStop, onOpenRun, onOpenPage }: { step: MapStep; onStop: ((id: string) => void) | undefined; snap: AgentSnapshot; client: StoreClient; readOnly: boolean; onClose: () => void; onOpenRun: (id: string) => void; onOpenPage: (id: string) => void }) {
  const run: Rec<RunData> | undefined = snap.runs.find((r) => r.id === step.runID);
  const result = run?.data.result ?? run?.data.error;
  return <article className="stage-item" data-testid="home-step" aria-label={`Step: ${step.title}`}>
    <header><span className="stage-tools"><Mark state={step.state} /><span className="t-meta">{STEP_LABEL[step.state]} · {step.who}</span>
      <BasedIconButton label="Close step" tooltip="Close step (Esc)" icon={<Icon name="close" size={20} />} onClick={onClose} /></span>
      <h2 className="stage-title" tabIndex={-1}>{step.title}</h2></header>
    <ol className="stage-moments">
      {run ? <BasedMoment state="done" title="Started" time={clock(toMs(run.data.startedAt))} /> : null}
      <BasedMoment state={step.state} title={step.state === "queued" ? "Waiting for its turn" : STEP_LABEL[step.state]} time={step.state === "queued" ? "Next" : clock(step.atMs)} />
    </ol>
    <BasedEmbed icon={<Icon name={run?.data.error ? "stop" : "page"} size={16} />} title={result ? "Result" : "Instructions"} tone={run?.data.error ? "danger" : undefined}
      aside={step.runID ? <>
        {onStop && (step.state === "running" || step.state === "queued") ? <BasedButton label="Stop run" variant="ghost" icon={<Icon name="stop" size={16} />} onClick={() => onStop(step.runID!)} /> : null}
        <BasedButton label="Open run" variant="ghost" onClick={() => onOpenRun(step.runID!)} /></> : undefined}>
      {/* Elija 24.12.2026: „das ist nicht mal Markdown formatiert“ – das Ergebnis ist die Seite des Laufs, hier wie überall. */}
      {run && run.data.status === "done" && result
        ? <RunResultPage client={client} runID={run.id} fallback={String(result)} plain={false} readOnly={readOnly} onOpenPage={onOpenPage} />
        : result ? <AgentText text={String(result)} />
        : <TaskText className="stage-text" text={String(run?.data.instructions || step.title)} />}
    </BasedEmbed>
  </article>;
}
