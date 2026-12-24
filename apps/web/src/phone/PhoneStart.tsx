// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Start am Telefon in drei Richtungen (look.ts). Alle drei zeigen dieselben Daten: was auf dich wartet, was läuft,
// Heute, Projekte, zuletzt Geöffnetes. Sie unterscheiden sich im Aufbau und in der Tiefe:
//   sheet   – der Tag auf einem Blatt, was wartet liegt darüber; die Orte stehen auf der Seite, keine Reiter.
//   console – ein dichter Strom mit Filtern, bedient von einer dunklen Konsole unten.
//   desk    – Seiten mit Gesicht, Projekte klappen an Ort und Stelle auf.
import { useMemo, useState, type ReactNode } from "react";
import type { AgentSnapshot } from "@based/brain";
import { homeItemTime, type HomeItem } from "@based/brain/home";
import { ProgressCircle, StatusCircle } from "@based/ui";
import { BasedButton, BasedIconButton } from "@based/ui/astryx";
import { Icon, type IconName } from "../icons.js";
import { ago } from "../home/WorkStage.js";
import { projectMap, type MapProject } from "../home/mapSteps.js";
import { routeIcon } from "../components/TabBar.js";
import type { Route } from "../shell/router.js";
import { PHONE_ASK, PHONE_SEARCH, readLook } from "./look.js";
import { PHONE_CREATE } from "./phoneNew.js";
import "./looks.css";

export interface StartPage { id: string; title: string; kind: string; tile: ReactNode; at?: number | undefined }

export interface PhoneStartProps {
  pages: readonly StartPage[]; snap: AgentSnapshot | undefined; items: readonly HomeItem[]; now: number; workspace: string;
  onOpenPage: (id: string) => void; onNavigate: (r: Route) => void; onItem: (item: HomeItem) => void;
  onDecide?: ((item: HomeItem, allow: boolean) => void) | undefined; onDone: (item: HomeItem) => void;
  onAgenda: () => void; onStart?: (() => void) | undefined; onCustomize: () => void;
}

const TONES = ["green", "blue", "purple", "pink", "red"] as const;

const PLACES: readonly { label: string; route: Route; tone: string }[] = [
  { label: "Calendar", route: { name: "calendar" }, tone: "red" }, { label: "Mail", route: { name: "mail" }, tone: "purple" },
  { label: "Library", route: { name: "library" }, tone: "orange" }, { label: "Agents", route: { name: "team" }, tone: "pink" },
  { label: "Chat", route: { name: "chat" }, tone: "" }, { label: "Meetings", route: { name: "meetings" }, tone: "" },
  { label: "Contacts", route: { name: "customers", view: "people" }, tone: "" }, { label: "Drive", route: { name: "drive" }, tone: "" },
  { label: "Trash", route: { name: "trash" }, tone: "" }, { label: "Settings", route: { name: "settings" }, tone: "" },
];
const CUTS: Partial<Record<IconName, IconName>> = { home: "homeDoor", tasks: "tasksCheck", calendar: "calendarRule", mail: "mailFlap", drive: "driveRule" };
const FILL: ReadonlySet<IconName> = new Set<IconName>(["bell", "chat", "agent", "library", "tasks", "calendar", "mail", "drive", "page"]);

function Glyph({ name, tone, size = 24 }: { name: IconName; tone?: string | undefined; size?: number }) {
  return <span className="lk-glyph" data-tone={tone || undefined}><Icon name={name} size={size} filled={FILL.has(name)} {...(CUTS[name] ? { cut: CUTS[name] } : {})} /></span>;
}

function Row({ lead, title, sub, end, tone, onClick, testID, className = "" }: {
  lead?: ReactNode; title: string; sub?: string | undefined; end?: ReactNode; tone?: "needs" | "danger" | undefined; onClick: () => void; testID?: string; className?: string;
}) {
  return <button type="button" className={"lk-row " + className} onClick={onClick} data-testid={testID}>
    {lead ? <span className="lk-lead" aria-hidden="true">{lead}</span> : null}
    <span className="lk-text"><span className="lk-title">{title}</span>{sub ? <span className="lk-sub">{sub}</span> : null}</span>
    {end !== undefined && end !== "" ? <span className="lk-end" data-tone={tone}>{end}</span> : null}
  </button>;
}

export function PhoneStart(props: PhoneStartProps) {
  const { pages, snap, items, now, workspace, onOpenPage, onNavigate, onItem, onDecide, onDone, onAgenda, onStart, onCustomize } = props;
  const look = readLook();
  const minute = Math.floor(now / 60_000);
  const [filter, setFilter] = useState<"all" | "needs" | "running" | "today">("all");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const projects = useMemo(() => snap ? projectMap(snap, now).filter((p) => p.id) : [], [snap, minute]);
  const needs = items.filter((it) => it.group === "needs"), running = items.filter((it) => it.group === "running");
  const today = items.filter((it) => (it.group === "overdue" || it.group === "today"));
  const weekday = new Date(now).toLocaleDateString("en-GB", { weekday: "long" });
  const date = new Date(now).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const agentName = (it: HomeItem) => {
    const id = snap?.runs.find((r) => r.id === it.runID)?.data.agentID;
    return snap?.agents?.find((a) => a.id === id)?.name ?? "Based";
  };
  const projectName = (it: HomeItem) => projects.find((p) => p.id === it.projectID)?.name;
  const time = (it: HomeItem) => { const t = homeItemTime(it, now); return t === "Today" || t === "today" ? undefined : t; };
  const where = (it: HomeItem) => projectName(it) ?? it.context;
  const seen = (p: StartPage) => p.at ? ago(p.at, now) === "now" ? "Now" : ago(p.at, now) : undefined;

  const tools = <div className="lk-tools">
    <BasedIconButton label="Search" testID="phone-head-search" icon={<Icon name="search" size={22} />} onClick={() => window.dispatchEvent(new CustomEvent(PHONE_SEARCH))} />
    <BasedIconButton label="Create" testID="phone-head-create" icon={<Icon name="plus" size={24} />}
      onClick={() => window.dispatchEvent(new CustomEvent(PHONE_CREATE, { detail: document.querySelector("[data-testid=phone-head-create]") }))} />
  </div>;
  const initial = (it: HomeItem) => <span className="lk-agent">{agentName(it).slice(0, 1)}</span>;
  const approval = (it: HomeItem) => <article className="lk-approval" key={it.key}>
    <Row lead={look === "console" ? initial(it) : <StatusCircle state="needs" size={24} />} title={it.title} sub={it.context} onClick={() => onItem(it)} />
    <div className="lk-decide">
      {it.kind === "approval" && onDecide ? <>
        <BasedButton label="Deny" variant="secondary" onClick={() => onDecide(it, false)} />
        <BasedButton label="Allow" variant="primary" onClick={() => onDecide(it, true)} />
      </> : <BasedButton label={it.kind === "question" ? "Answer" : "Review"} variant="primary" onClick={() => onItem(it)} />}
    </div>
  </article>;
  const task = (it: HomeItem, end?: string) => <div className="lk-task" key={it.key}>
    {it.kind === "event" ? <span className="lk-lead"><Glyph name="calendar" tone="red" size={22} /></span>
      : <button type="button" role="checkbox" aria-checked="false" className="lk-check" aria-label={`Complete ${it.title}`} onClick={() => onDone(it)}><span /></button>}
    <Row title={it.title} sub={end === undefined ? where(it) : undefined} end={end ?? time(it)} tone={it.group === "overdue" ? "danger" : undefined} onClick={() => onItem(it)} />
  </div>;
  const ring = (p: MapProject, size = 24) => p.status === "running" ? <StatusCircle state="running" size={size} />
    : p.status === "needs" ? <StatusCircle state="needs" size={size} /> : <ProgressCircle part={p.total ? p.done / p.total : 0} size={size} />;
  const stand = (p: MapProject) => p.status === "needs" ? "Needs you" : p.status === "running" ? "Working" : p.total ? `${p.total - p.done} open` : "";
  const openProject = (p: MapProject) => onNavigate({ name: "project", id: p.id });

  if (look === "console") {
    const chips = [["all", "All", 0], ["needs", "Needs you", needs.length], ["running", "Running", running.length], ["today", "Today", today.length]] as const;
    const on = (id: typeof filter) => filter === "all" || filter === id;
    return <div className="lk lk-console" data-testid="phone-today">
      <header className="lk-head"><h1>Home</h1>{tools}</header>
      <div className="lk-chips" role="group" aria-label="Show">{chips.map(([id, label, n]) =>
        <button key={id} type="button" className="lk-chip" aria-pressed={filter === id} onClick={() => setFilter(id)}><span>{label}{n ? <b>{n}</b> : null}</span></button>)}</div>
      {on("needs") ? needs.slice(0, 2).map(approval) : null}
      {on("running") && running.length ? <section><h2>Running</h2>{running.slice(0, 3).map((it) =>
        <Row key={it.key} lead={<span className="lk-tile">{agentName(it).slice(0, 1)}<i><StatusCircle state="running" size={16} /></i></span>} title={it.title} sub={agentName(it)} end={homeItemTime(it, now)} onClick={() => onItem(it)} />)}</section> : null}
      {on("today") && today.length ? <section data-testid="phone-agenda"><h2>Today</h2>{today.slice(0, 4).map((it) => task(it, time(it) ?? where(it) ?? ""))}</section> : null}
      {filter === "all" && projects.length ? <section data-testid="phone-projects"><h2>Projects</h2>{projects.slice(0, 4).map((p) => <Row key={p.id} lead={ring(p, 22)} title={p.name} end={stand(p)} tone={p.status === "needs" ? "needs" : undefined} onClick={() => openProject(p)} />)}</section> : null}
      {filter === "all" ? <section data-testid="home-recent"><h2>Recent</h2>{pages.slice(0, 4).map((p) =>
        <Row key={p.id} lead={<span className="lk-tile">{p.tile}</span>} title={p.title} end={seen(p)} onClick={() => onOpenPage(p.id)} />)}
        {onStart ? <Row lead={<span className="lk-tile"><Icon name="edit" size={20} /></span>} title="Start writing" onClick={onStart} /> : null}
        <Row lead={<span className="lk-tile"><Icon name="more" size={20} /></span>} title="Customize" testID="customize-overview" onClick={onCustomize} /></section> : null}
    </div>;
  }

  if (look === "desk") {
    const toggle = (id: string) => setClosed((c) => { const n = new Set(c); if (!n.delete(id)) n.add(id); return n; });
    return <div className="lk lk-desk" data-testid="phone-today">
      <header className="lk-head"><h1><span className="lk-mark" aria-hidden="true">{workspace.slice(0, 1)}</span>{workspace}</h1>{tools}</header>
      <button type="button" className="lk-askcard" onClick={() => window.dispatchEvent(new CustomEvent(PHONE_ASK))}>Ask Based…<span aria-hidden="true"><Icon name="send" size={20} /></span></button>
      {needs.length || running.length ? <div className="lk-card lk-now">{needs.slice(0, 2).map(approval)}
        {running.slice(0, 2).map((it) => <Row key={it.key} className="lk-foot" lead={<StatusCircle state="running" size={22} />} title={it.title} sub={`${agentName(it)} is working`} onClick={() => onItem(it)} />)}</div> : null}
      {pages.length ? <section data-testid="home-recent"><h2>Jump back in</h2><div className="lk-covers">{pages.slice(0, 8).map((p, i) =>
        <button type="button" key={p.id} className="lk-cover" data-tone={TONES[i % TONES.length]} onClick={() => onOpenPage(p.id)}><i aria-hidden="true" /><span className="lk-face" aria-hidden="true">{p.tile}</span><b>{p.title}</b><small>{seen(p) ?? (p.kind === "database" ? "Database" : "Page")}</small></button>)}</div></section> : null}
      {projects.length ? <section data-testid="phone-projects"><h2>Projects</h2><div className="lk-card">{projects.slice(0, 5).map((p) => {
        const mine = today.filter((it) => it.projectID === p.id || projectName(it) === p.name), open = !closed.has(p.id);
        return <div key={p.id} className="lk-project"><div className="lk-projectrow">
          <button type="button" className="lk-toggle" aria-expanded={open} aria-label={`Show tasks of ${p.name}`} onClick={() => toggle(p.id)}><Icon name={open ? "down" : "right"} size={20} /></button>
          <Row title={p.name} end={ring(p, 22)} onClick={() => openProject(p)} /></div>
          {open ? <>{p.steps.slice(0, 2).map((s, i) => <Row key={i} className="lk-step" lead={<StatusCircle state={s.state === "queued" ? "open" : s.state === "needs" || s.state === "running" || s.state === "done" ? s.state : "failed"} size={20} />} title={s.title} onClick={() => openProject(p)} />)}{mine.map((it) => task(it, "Today"))}</> : null}
        </div>;
      })}</div></section> : null}
      {today.length ? <section data-testid="phone-agenda"><h2>Today</h2><div className="lk-card">{today.slice(0, 4).map((it) => task(it))}<Row className="lk-more" title="All agenda" testID="phone-all-agenda" onClick={onAgenda} /></div></section> : null}
      <Row className="lk-quiet" title="Customize this page" testID="customize-overview" onClick={onCustomize} />
    </div>;
  }

  return <div className="lk lk-sheet" data-testid="phone-today">
    <header className="lk-head"><h1>{weekday}<small>{date}</small></h1>{tools}</header>
    {needs.length || running.length ? <div className="lk-lifted" data-testid="phone-now">{needs.slice(0, 2).map(approval)}
      {running.slice(0, 1).map((it) => <Row key={it.key} className="lk-tucked" lead={<StatusCircle state="running" size={20} />} title={it.title} end="Working" onClick={() => onItem(it)} />)}</div> : null}
    <div className="lk-paper">
      <section aria-label="Lists">
        <Row lead={<Glyph name="bell" tone="blue" />} title="Inbox" end={needs.length || undefined} tone="needs" onClick={() => onNavigate({ name: "notifications" })} />
        <Row lead={<Glyph name="tasks" tone="green" />} title="Tasks" end={today.length || undefined} onClick={() => onNavigate({ name: "tasks" })} />
      </section>
      {today.length ? <section data-testid="phone-agenda"><h2>Today</h2>{today.slice(0, 4).map((it) => task(it))}</section> : null}
      {projects.length ? <section data-testid="phone-projects"><h2>Projects</h2>{projects.slice(0, 5).map((p) => <Row key={p.id} lead={ring(p)} title={p.name} end={stand(p)} tone={p.status === "needs" ? "needs" : undefined} onClick={() => openProject(p)} />)}</section> : null}
      <section data-testid="home-recent"><h2>Recent</h2>{pages.slice(0, 4).map((p) => <Row key={p.id} lead={<span className="lk-glyph">{p.tile}</span>} title={p.title} end={seen(p)} onClick={() => onOpenPage(p.id)} />)}
        {onStart ? <Row lead={<Glyph name="edit" />} title="Start writing" onClick={onStart} /> : null}</section>
      <section><h2>Places</h2>{PLACES.map((p) => <Row key={p.label} lead={<Glyph name={routeIcon(p.route)} tone={p.tone} />} title={p.label} onClick={() => onNavigate(p.route)} />)}</section>
      <Row className="lk-quiet" lead={<Icon name="more" size={22} />} title="Customize this page" testID="customize-overview" onClick={onCustomize} />
    </div>
  </div>;
}
