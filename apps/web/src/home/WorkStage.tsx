// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Bühne von Home (Elija, 22.12.2026, nach Vorbildern ausgewählt): „Overview“ zeigt die Projekte als Baum mit ihren
// Schritten (Linear), „Timeline“ dieselben Schritte auf einer Zeitachse mit Abhängigkeiten (Notion). Ein Klick auf ein
// Projekt macht es zum Thema des Eingabefelds, ein Klick auf einen Schritt öffnet ihn an Ort und Stelle.
import { dateText } from "@based/core";
import { ProgressCircle } from "@based/ui";
import { useMemo, useState, type CSSProperties } from "react";
import type { AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedButton, BasedEmpty, BasedIconButton, BasedMenu, BasedStepMark, BasedWorkBar, BasedWorkRow, STEP_LABEL, type BasedStepState } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { useDeleteProject } from "./deleteProject.js";
import { NewProject } from "./NewProject.js";
import { inWindow, lineSteps, onAxis, projectMap, type MapProject, type MapStep, type ProjectsWork } from "./mapSteps.js";
import "./workStage.css";

export type StageView = "overview" | "timeline";
const STATUS: Record<MapProject["status"], string> = { needs: "Needs you", running: "Working", queued: "Queued", ready: "On track", paused: "Paused", done: "Done" };
const STATE: Partial<Record<MapProject["status"], BasedStepState>> = { needs: "needs", running: "running" };
/** So viele Schritte stehen unter einem Projekt; der Rest ist einen Klick entfernt. */
const SHOWN = 4;
const DAY = 86_400_000, BEFORE = 2, DAYS = 8;

export const Mark = ({ state }: { state: BasedStepState }) => <BasedStepMark state={state} />;

/** „now“, „12m“, „3h“, „2d“. */
export function ago(ms: number, now: number): string {
  const m = Math.max(0, Math.floor((now - ms) / 60_000));
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

/** Fortschritt des Projekts als Bogen; ohne Aufgaben ein leerer Ring. */
const Part = ({ p }: { p: MapProject }) => <span className="stage-mark" aria-hidden="true"><ProgressCircle part={p.total ? p.done / p.total : 0} /></span>;

export function WorkStage({ client, snap, work, now, writable, view, focus, omit, onFocus, onNavigate, onStep }: {
  client: StoreClient; snap: AgentSnapshot; now: number; writable: boolean; view: StageView;
  /** Aufgaben der Projekte aus dem Tracker (offene werden Schritte, erledigte zählen im Fortschritt). */
  work?: ProjectsWork | undefined;
  /** Projekt, auf das sich das Eingabefeld gerade bezieht. */
  focus: string; onFocus: (id: string) => void;
  /** Die Anfrage, die gerade als eigener Abschnitt über den Projekten steht: sie steht hier nicht noch einmal. */
  omit?: string | undefined;
  onNavigate: (r: Route) => void; onStep: (step: MapStep) => void;
}) {
  const [adding, setAdding] = useState(false);
  const { ask: askDelete, confirm: deleteConfirm } = useDeleteProject(client);
  const [flipped, flip] = useState<ReadonlySet<string>>(new Set());
  const minute = Math.floor(now / 60_000);
  const map = useMemo(() => projectMap(snap, now, omit, work), [snap, minute, work, omit]);
  // Offen steht, wo etwas passiert; Ruhendes ist eine Zeile.
  const isOpen = (p: MapProject) => (p.status === "needs" || p.status === "running" || p.status === "queued") !== flipped.has(p.id);
  const all = (p: MapProject) => onNavigate(p.id ? { name: "project", id: p.id } : { name: "team", tab: "runs" });
  const form = adding ? <NewProject key="new-project" client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null;
  return <section className="work-stage" aria-label="Projects" data-testid="home-flow">
    {/* Das Formular steht mit und ohne Projekte an derselben Stelle, sonst finge es beim ersten Projekt leer von vorn an (Astra, E1-003). */}
    {!map.length ? form ? null : <BasedEmpty title="No projects yet" description="Create one, or tell the main agent below what you want to get done."
      {...(writable ? { action: { label: "New project", onClick: () => setAdding(true) } } : {})} /> : view === "timeline" ? <Axis map={map} now={now} onStep={onStep} onOpen={all} /> : <>
      <ul className="stage-tree">
        {map.map((p) => {
          // Ohne Projekt wächst die Liste sonst mit jedem Lauf: Offenes und nur das zuletzt Fertige (Elija 24.12.2026).
          const last = p.steps.findLast((s) => s.state === "done" || s.state === "failed");
          const own = p.id ? p.steps : p.steps.filter((s) => s === last || (s.state !== "done" && s.state !== "failed"));
          const open = isOpen(p), steps = lineSteps(own, SHOWN), rest = p.steps.length - steps.length;
          return <li key={p.id || "none"} data-testid="home-project">
            <BasedWorkRow title={p.name || "No project"} detail={p.goal} mark={<Part p={p} />} status={STATUS[p.status]} state={STATE[p.status]}
              progress={{ done: p.done, total: p.total }} people={[...new Set(p.steps.flatMap((s) => s.people ?? [s.who]))]} time={p.steps.length ? ago(p.atMs, now) : ""} selected={!!p.id && p.id === focus}
              {...(p.steps.length ? { toggle: { open, icon: <Icon name="chevron" size={16} />, onToggle: () => flip((f) => { const n = new Set(f); if (!n.delete(p.id)) n.add(p.id); return n; }) } } : {})}
              onClick={() => p.id && p.status !== "paused" ? onFocus(p.id === focus ? "" : p.id) : all(p)}
              actions={p.id ? <BasedMenu label={"More for " + p.name} icon={<Icon name="more" size={16} />} variant="ghost" align="end" items={[
                { label: "Open", onSelect: () => all(p) },
                { label: "Open chat", onSelect: () => onNavigate({ name: "chat", projectID: p.id }) },
                ...(writable ? [{}, { label: "Delete project…", danger: true, onSelect: () => askDelete(p) }] : []),
              ]} /> : <BasedIconButton label="Open all runs" icon={<Icon name="forward" size={16} />} onClick={() => all(p)} />} />
            {open && steps.length ? <ul aria-label={`Steps in ${p.name}`}>
              {steps.map((s) => <li key={s.id}><BasedWorkRow child testID="map-step" title={s.title} mark={<Mark state={s.state} />} state={s.state} status={s.label ?? STEP_LABEL[s.state]}
                people={s.people ?? [s.who]} time={ago(s.atMs, now)} onClick={() => onStep(s)} /></li>)}
            </ul> : null}
            {open && rest > 0 ? <span className="stage-more"><BasedButton label={`${rest} more`} ariaLabel={`${rest} more steps in ${p.name}`} variant="ghost" onClick={() => all(p)} /></span> : null}
          </li>;
        })}
      </ul>
      {writable && !adding ? <span className="stage-new"><BasedButton label="New project" variant="ghost" icon={<Icon name="plus" size={16} />} onClick={() => setAdding(true)} /></span> : null}
    </>}
    {form}
    {deleteConfirm}
  </section>;
}

export function Axis({ map, now, onStep, onOpen }: { onOpen: (project: MapProject) => void; map: readonly MapProject[]; now: number; onStep: (s: MapStep) => void }) {
  // Elija 24.12.2026: Die Achse lässt sich blättern (eine Woche vor und zurück), „Today“ führt zurück.
  const [shift, setShift] = useState(0);
  const today = dayStart(now), from = dayStart(now, shift - BEFORE), to = dayStart(now, shift + DAYS - BEFORE);
  const days = Array.from({ length: DAYS }, (_, i) => dayStart(now, shift + i - BEFORE));
  const shown = (ms: number) => dateText(ms, { day: "numeric", month: "short" });
  const at = ((now - from) / (to - from)) * 100;
  // Elija 24.12.2026: Auf die Zeitachse gehören Projekte. Einzelne Läufe und Fragen ohne Projekt stehen in den Runs.
  const groups = map.filter((p) => p.id).map((p) => ({ p, rows: onAxis(lineSteps(p.steps.filter((s) => inWindow(s, from, to, now)), 6), from, to, now) })).filter((g) => g.rows.length);
  return <div className="axis" data-testid="home-axis" style={{ "--days": DAYS, "--now": `${at}%` } as CSSProperties}>
    <div className="axis-nav" role="group" aria-label="Timeline range">
      <span className="t-meta" data-testid="axis-range">{shown(from)} – {shown(days[days.length - 1]!)}</span>
      {shift ? <BasedButton label="Today" variant="ghost" onClick={() => setShift(0)} /> : null}
      <BasedIconButton label="Earlier" tooltip="One week earlier" icon={<span className="axis-back"><Icon name="forward" size={16} /></span>} onClick={() => setShift((n) => n - 7)} />
      <BasedIconButton label="Later" tooltip="One week later" icon={<Icon name="forward" size={16} />} onClick={() => setShift((n) => n + 7)} />
    </div>
    <div className="axis-days">{days.map((d) => <span key={d} className="t-meta" data-today={d === today ? "" : undefined} data-weekend={[0, 6].includes(new Date(d + DAY / 2).getDay()) ? "" : undefined}>
      {dateText(d, { weekday: "short" })} <b>{new Date(d).getDate()}</b></span>)}</div>
    <div className="axis-body">
      <div className="axis-grid" aria-hidden="true">{days.map((d) => <span key={d} data-weekend={[0, 6].includes(new Date(d + DAY / 2).getDay()) ? "" : undefined} />)}</div>
      {at >= 0 && at <= 100 ? <i className="axis-now" aria-hidden="true" /> : null}
      {groups.length ? groups.map(({ p, rows }) => <section key={p.id || "none"} aria-label={p.name} data-testid="home-project">
        <h3 className="t-label axis-name"><Part p={p} />
          <BasedButton variant="ghost" size="sm" label={p.name} ariaLabel={`Open project ${p.name}`} onClick={() => onOpen(p)} />
          <span className="t-meta">{p.done}/{p.total}</span></h3>
        <ol>{rows.map(({ step, from: x, to: end, after }, i) => <li key={step.id}>
          {after.map((n) => <i key={n} className="axis-dep" aria-hidden="true" style={{ "--x": `${rows[n]!.from}%`, "--w": `${x - rows[n]!.from}%`, "--rows": i - n } as CSSProperties} />)}
          <BasedWorkBar title={step.title} state={step.state} who={step.who} from={x} to={end} mark={<Mark state={step.state} />} onClick={() => onStep(step)} testID="axis-step" />
        </li>)}</ol>
      </section>) : <p className="t-desc axis-none">Nothing planned or worked on in your projects these days. Single runs are under Agents.</p>}
    </div>
  </div>;
}
