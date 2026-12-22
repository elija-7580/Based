// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Die Bühne von Home (Elija, 22.12.2026, nach Vorbildern ausgewählt): „Overview“ zeigt die Projekte als Baum mit ihren
// Schritten (Linear), „Timeline“ dieselben Schritte auf einer Zeitachse mit Abhängigkeiten (Notion). Ein Klick auf ein
// Projekt macht es zum Thema des Eingabefelds, ein Klick auf einen Schritt öffnet ihn an Ort und Stelle.
import { useMemo, useState, type CSSProperties } from "react";
import type { AgentSnapshot } from "@based/brain";
import { dayStart } from "@based/brain/home";
import { BasedButton, BasedEmpty, BasedIconButton, BasedStepMark, BasedWorkBar, BasedWorkRow, STEP_LABEL, type BasedStepState } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import type { StoreClient } from "../worker/client.js";
import { NewProject } from "./NewProject.js";
import { lineSteps, onAxis, projectMap, type MapProject, type MapStep, type ProjectsWork } from "./mapSteps.js";
import "./workStage.css";

export type StageView = "overview" | "timeline";
const STATUS: Record<MapProject["status"], string> = { needs: "Needs you", running: "Working", queued: "Queued", ready: "On track", paused: "Paused", done: "Done" };
const STATE: Partial<Record<MapProject["status"], BasedStepState>> = { needs: "needs", running: "running" };
/** So viele Schritte stehen unter einem Projekt; der Rest ist einen Klick entfernt. */
const SHOWN = 4;
const DAY = 86_400_000, BEFORE = 2, DAYS = 8;

export const stepIcon = (state: BasedStepState) => state === "done" ? <Icon name="check" size={14} /> : state === "failed" ? <Icon name="close" size={14} /> : null;
export const Mark = ({ state }: { state: BasedStepState }) => <BasedStepMark state={state} icon={stepIcon(state)} />;

/** „now“, „12m“, „3h“, „2d“. */
export function ago(ms: number, now: number): string {
  const m = Math.max(0, Math.floor((now - ms) / 60_000));
  return m < 1 ? "now" : m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}

const Tile = ({ name }: { name: string }) => <span className="stage-tile" data-tint={[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % 5} aria-hidden="true"><Icon name={name ? "folder" : "agent"} size={16} /></span>;

export function WorkStage({ client, snap, work, now, writable, view, focus, onFocus, onNavigate, onStep }: {
  client: StoreClient; snap: AgentSnapshot; now: number; writable: boolean; view: StageView;
  /** Aufgaben der Projekte aus dem Tracker (offene werden Schritte, erledigte zählen im Fortschritt). */
  work?: ProjectsWork | undefined;
  /** Projekt, auf das sich das Eingabefeld gerade bezieht. */
  focus: string; onFocus: (id: string) => void;
  onNavigate: (r: Route) => void; onStep: (step: MapStep) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [flipped, flip] = useState<ReadonlySet<string>>(new Set());
  const minute = Math.floor(now / 60_000);
  const map = useMemo(() => projectMap(snap, now, undefined, work), [snap, minute, work]);
  // Offen steht, wo etwas passiert; Ruhendes ist eine Zeile.
  const isOpen = (p: MapProject) => (p.status === "needs" || p.status === "running" || p.status === "queued") !== flipped.has(p.id);
  const all = (p: MapProject) => onNavigate(p.id ? { name: "project", id: p.id } : { name: "team", tab: "runs" });
  const form = adding ? <NewProject client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null;
  if (!map.length) return <section className="work-stage" aria-label="Projects" data-testid="home-flow">
    {form ?? <BasedEmpty title="No projects yet" description="Create one, or tell the main agent below what you want to get done."
      {...(writable ? { action: { label: "New project", onClick: () => setAdding(true) } } : {})} />}
  </section>;
  return <section className="work-stage" aria-label="Projects" data-testid="home-flow">
    {view === "timeline" ? <Axis map={map} now={now} onStep={onStep} /> : <>
      <div className="stage-cols t-meta" aria-hidden="true"><span>Name</span><span>Status</span><span>Progress</span><span>Agents</span><span>Activity</span></div>
      <ul className="stage-tree">
        {map.map((p) => {
          const open = isOpen(p), steps = lineSteps(p.steps, SHOWN), rest = p.steps.length - steps.length;
          return <li key={p.id || "none"} data-testid="home-project">
            <BasedWorkRow title={p.name || "No project"} detail={p.goal} mark={<Tile name={p.id ? p.name : ""} />} status={STATUS[p.status]} state={STATE[p.status]}
              progress={{ done: p.done, total: p.total }} people={[...new Set(p.steps.flatMap((s) => s.people ?? [s.who]))]} time={p.steps.length ? ago(p.atMs, now) : ""} selected={!!p.id && p.id === focus}
              {...(p.steps.length ? { toggle: { open, icon: <Icon name="chevron" size={16} />, onToggle: () => flip((f) => { const n = new Set(f); if (!n.delete(p.id)) n.add(p.id); return n; }) } } : {})}
              onClick={() => p.id && p.status !== "paused" ? onFocus(p.id === focus ? "" : p.id) : all(p)}
              actions={<BasedIconButton label={`Open ${p.id ? p.name : "all runs"}`} icon={<Icon name="forward" size={16} />} onClick={() => all(p)} />} />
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
  </section>;
}

function Axis({ map, now, onStep }: { map: readonly MapProject[]; now: number; onStep: (s: MapStep) => void }) {
  const today = dayStart(now), from = dayStart(now, -BEFORE), to = dayStart(now, DAYS - BEFORE);
  const days = Array.from({ length: DAYS }, (_, i) => dayStart(now, i - BEFORE));
  const at = ((now - from) / (to - from)) * 100;
  const groups = map.map((p) => ({ p, rows: onAxis(lineSteps(p.steps.filter((s) => !s.rowID || !!s.runID || !!s.span), 6), from, to, now) })).filter((g) => g.rows.length);
  return <div className="axis" style={{ "--days": DAYS, "--now": `${at}%` } as CSSProperties}>
    <div className="axis-days">{days.map((d) => <span key={d} className="t-meta" data-today={d === today ? "" : undefined} data-weekend={[0, 6].includes(new Date(d + DAY / 2).getDay()) ? "" : undefined}>
      {new Date(d).toLocaleDateString("en-GB", { weekday: "short" })} <b>{new Date(d).getDate()}</b></span>)}</div>
    <div className="axis-body">
      <div className="axis-grid" aria-hidden="true">{days.map((d) => <span key={d} data-weekend={[0, 6].includes(new Date(d + DAY / 2).getDay()) ? "" : undefined} />)}</div>
      <i className="axis-now" aria-hidden="true" />
      {groups.length ? groups.map(({ p, rows }) => <section key={p.id || "none"} aria-label={p.name} data-testid="home-project">
        <h3 className="t-label axis-name"><Tile name={p.id ? p.name : ""} />{p.name}<span className="t-meta">{p.done}/{p.total}</span></h3>
        <ol>{rows.map(({ step, from: x, to: end, after }, i) => <li key={step.id}>
          {after.map((n) => <i key={n} className="axis-dep" aria-hidden="true" style={{ "--x": `${rows[n]!.from}%`, "--w": `${x - rows[n]!.from}%`, "--rows": i - n } as CSSProperties} />)}
          <BasedWorkBar title={step.title} state={step.state} who={step.who} from={x} to={end} mark={<Mark state={step.state} />} onClick={() => onStep(step)} testID="axis-step" />
        </li>)}</ol>
      </section>) : <p className="t-desc axis-none">Nothing was worked on in these days. Tell the main agent what comes next.</p>}
    </div>
  </div>;
}
