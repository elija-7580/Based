// BSD-133 (Mockup v10, ProjectV10): Projekt-Detail. Kopf mit Projekt-Kachel, Status und Ziel, Kennzahlen (Running,
// Done this week, Planned, Budget im Monat), Timeline 2 Wochen zurück / 1 voraus, „Updates from the main agent“;
// rechts Running now, „Landed here“, Pages (Unterseiten der Projektseite), Up next und ein Eingabefeld an den
// Hauptagenten mit Projekt-Bezug (die Eingabe wird mit „For <Projekt>:“ eingeleitet – der Kern kennt noch keinen
// Projekt-Kontext beim Senden).
import { guarded } from "../shell/ViewBoundary.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { toMs, type domain } from "@based/brain";
import { projectDetail } from "@based/brain/home";
import { useContext, useEffect, useRef, useState } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { Composer } from "../components/Composer.js";
import { Icon } from "../icons.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Connected } from "../components/Connected.js";
import { AreaActions } from "../shell/AreaActions.js";
import { BasedButton, BasedLinkRow, BasedMenu, BasedShowMore } from "@based/ui/astryx";
import { showTasksOfProject } from "../tasks/projectIntent.js";
import { ProjectEditDialog } from "./ProjectEditDialog.js";
import { ProjectRoadmap } from "./ProjectRoadmap.js";
import { useNow, when } from "./hooks.js";
import { Timeline } from "./Timeline.js";
import "./home.css";

interface Props {
  client: StoreClient;
  state: ShellState;
  projectID: string;
  showDetails: boolean;
  onNavigate: (r: Route) => void;
  onOpenPage: (id: string) => void;
}

export const ProjectDetailScreen = guarded("ProjectDetailScreen", ProjectDetailScreenContent);
function ProjectDetailScreenContent({ client, state, projectID, showDetails, onNavigate, onOpenPage }: Props) {
  const rt = tasksRuntime(client);
  const snap = state.agents;
  const now = useNow(5000);
  const [sentProject, setSentProject] = useState<string>();
  const writable = state.status.state !== "readonly";
  const ask = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const active = useContext(ActivePane);
  // F2 bearbeitet das Projekt (Codex-Review F22) – nicht aus einem Eingabefeld, nur im aktiven Bereich
  useEffect(() => {
    if (!active || !writable) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.key !== ACTION_KEYS.edit || ownsPlainKeys(e.target)) return;
      e.preventDefault();
      setEditing(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, writable]);

  useEffect(() => {
    if (state.ready && !snap) void client.agentSnapshot().catch(() => undefined);
  }, [state.ready, snap, client]);

  // Aufgaben des Projekts aus dem Tracker: seine Option „Project“ – ausdrücklich verbunden oder mit eindeutig gleichem
  // Namen, ohne „Connect“ (22.12.2026, ein Projekt). Neu geholt, wenn sich Seiten, Zeilen oder das Projekt selbst
  // ändern; `tasksRev` nach „Choose…“ (nur bei mehreren Kandidaten).
  const [tasks, setTasks] = useState<domain.ProjectTasks>();
  const [tasksRev, setTasksRev] = useState(0);
  const [linkError, setLinkError] = useState<string>();
  const projectRecord = snap?.projects.find((x) => x.id === projectID);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.agents<domain.ProjectTasks | undefined>({ op: "projectTasks", id: projectID }).then((t) => { if (live) setTasks(t); }, () => undefined);
    return () => { live = false; };
  }, [state.ready, client, projectID, state.titles, state.outline, projectRecord, tasksRev]);

  if (!snap) return <div className="detail"><p className="t-desc">Loading…</p></div>;
  const d = projectDetail(projectID, snap, now);
  if (!d) {
    return (
      <div className="detail"><div className="detail-inner">
        <Heading level={1}>This project no longer exists</Heading>
        <span><Button label="Back to Home" variant="secondary" onClick={() => onNavigate({ name: "home" })} /></span>
      </div></div>
    );
  }
  const p = d.project;
  const canAssign = writable && p.data.status === "active";
  const hasTimeline = d.timeline.lanes.some((lane) => lane.bars.length > 0);
  const pending = d.running.length > 0 || d.upNext.length > 0;
  const pages = p.data.pageID ? (state.outline?.children[p.data.pageID] ?? []).filter((id) => state.titles.has(id)) : [];
  const fmtDay = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const option = tasks?.linked[0];
  const toTasks = (view?: "timeline") => {
    if (!option) return;
    showTasksOfProject({ optionID: option.optionID, ...(view ? { view } : {}) });
    onNavigate({ name: "tasks" });
  };
  // Nur bei Mehrdeutigkeit (mehrere Projekte dieses Namens in Tasks oder hier): der Mensch wählt, was dazugehört.
  const candidates = tasks?.candidates ?? [];
  const choose = (s: domain.ProjectTasks["candidates"][number]) => {
    setLinkError(undefined);
    client.agents({ op: "linkProjectOption", id: p.id, databaseID: s.databaseID, optionID: s.optionID })
      .then(() => setTasksRev((n) => n + 1), (e: unknown) => setLinkError(e instanceof Error ? e.message : String(e)));
  };
  const sameTitles = new Set(candidates.map((c) => c.trackerTitle)).size < candidates.length;
  const taskMeta = (t: domain.ProjectTaskRow) => [t.status, t.dueMs !== undefined ? `due ${fmtDay(t.dueMs)}` : undefined, t.assignees.join(", ") || undefined].filter(Boolean).join(" · ");

  return (
    <div className="detail project-overview" data-testid="project-detail">
      <div className="detail-inner">
        <section style={{ display: "flex", gap: "var(--space-4)", alignItems: "center", flexWrap: "wrap" }}>
          <span className="project-tile" aria-hidden="true"><Icon name="teamspace" /></span>
          <span style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", flex: 1, minWidth: 0 }}>
            <Heading level={1}>{p.name}</Heading>
            <span className="t-desc project-subtitle">{p.data.goal || "No goal set"}</span>
          </span>
          <AreaActions main={canAssign ? { label: "Assign task", icon: null, onClick: () => ask.current?.querySelector("textarea")?.focus() } : undefined}
            more={[
              ...(writable ? [{ label: "Edit project…", description: "Goal, budget and permissions", keys: ACTION_KEYS.edit, onSelect: () => setEditing(true) }] : []),
              { label: "Open chat", description: "Everything about this project so far", onSelect: () => onNavigate({ name: "chat", projectID: p.id }) },
              ...(p.data.pageID && state.titles.has(p.data.pageID) ? [{ label: "Open project page", onSelect: () => onOpenPage(p.data.pageID!) }] : []),
            ]} />
        </section>

        {editing && writable ? <ProjectEditDialog client={client} project={p} onClose={() => setEditing(false)} /> : null}
        <div className="form-behind" hidden={editing && writable}>
        <div className="project-overview-state t-desc">
          <span>{p.data.status === "active" ? "Active" : p.data.status === "paused" ? "Paused" : "Done"}</span>
          <span>{p.data.autoReview ? "Automatic review" : "Manual review"}</span>
          {writable && !canAssign ? <span>Reopen the project to assign new work.</span> : null}
        </div>
        <section className="metrics" aria-label="Key figures">
          {d.metrics.map((m) => (
            <span key={m.label} className="metric"><span className="t-meta">{m.label}</span><span className="v">{m.value}</span>{m.sub ? <span className="t-meta">{m.sub}</span> : null}</span>
          ))}
        </section>

        <div className="detail-grid">
          <div className="detail-col">
            {hasTimeline ? <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
              <h2 className="t-section">Two weeks back, one ahead</h2>
              <Timeline data={d.timeline} axis={[fmtDay(d.timeline.fromMs), "today", fmtDay(d.timeline.toMs)]} />
            </section> : null}
            {tasks ? <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }} aria-label="Tasks" data-testid="project-tasks">
              <span style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                <h2 className="t-section" style={{ flex: 1, minWidth: 0 }}>Tasks</h2>
                {option ? <>
                  <span className="t-meta">{`${tasks.open} open · ${tasks.done} done`}</span>
                  <BasedButton variant="ghost" label="Open in Tasks" onClick={() => toTasks()} />
                </> : null}
                {candidates.length && writable ? <BasedMenu label="Choose…" align="end" items={candidates.map((c, i) => ({
                  label: sameTitles ? `${c.name} · ${c.trackerTitle} (${i + 1})` : `${c.name} · ${c.trackerTitle}`, description: "Show its tasks in this project", onSelect: () => choose(c),
                }))} /> : null}
              </span>
              {candidates.length
                ? <p className="t-desc" style={{ margin: 0 }}>{`More than one project is named “${candidates[0]!.name}”, so Based can't tell which tasks belong here. Choose the one in Tasks that is this project.`}</p>
                : option ? null : <p className="t-desc" style={{ margin: 0 }}>{`No tasks yet. A task you give ${p.name} from Home, or a task in Tasks whose project is named “${p.name}”, shows up here.`}</p>}
              {linkError ? <p className="t-desc" role="alert" style={{ margin: 0 }}>{linkError}</p> : null}
              {option && tasks.tasks.length === 0 ? <p className="t-desc" style={{ margin: 0 }}>{`No tasks in “${option.name}” yet.`}</p> : null}
              <BasedShowMore items={tasks.tasks} limit={10} noun="tasks">{(shown) => shown.map((t) => (
                <BasedLinkRow key={t.id} label={t.title} meta={taskMeta(t)} onClick={() => onOpenPage(t.id)}
                  icon={<Icon name={t.phase === "done" ? "check" : "tasks"} size={14} />} />
              ))}</BasedShowMore>
            </section> : null}
            {tasks ? <ProjectRoadmap client={client} projectID={p.id} projectName={p.name} writable={writable} refresh={tasks} hasTasks={tasks.tasks.length > 0}
              onOpenTask={onOpenPage} onOpenTimeline={option ? () => toTasks("timeline") : undefined} /> : null}
            <section style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }} aria-label="Updates from the main agent">
              <h2 className="t-section">Updates from the main agent</h2>
              {d.updates.length === 0 ? <p className="t-desc" style={{ margin: 0 }}>No updates yet. When the main agent files something into {p.name} or an agent finishes here, it shows up here and on the project page.</p> : null}
              {/* Audit A09: nichts wird ohne Weg zum Rest abgeschnitten */}
              <BasedShowMore items={d.updates} limit={12} noun="updates">{(shown) => shown.map((u) => (
                <span key={u.id} className="update-row" style={{ display: "flex", gap: "var(--space-3)" }}>
                  <span className="home-mono">{when(u.atMs, now)}</span>
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>{u.text}</span>
                </span>
              ))}</BasedShowMore>
            </section>
          </div>

          <aside className="detail-col">
            {pending ? <section className="panel-box" aria-label="Open work">
              <strong>Open work</strong>
              {d.running.length === 0 ? <span className="t-desc">Nothing right now.</span> : (
                <BasedShowMore items={d.running} limit={6} noun="runs">{(shown) => shown.map((r) => (
                  <BasedLinkRow key={r.id} label={r.data.title || r.name}
                    meta={r.data.status === "needsYou" ? "Needs you" : r.data.status === "queued" ? "Queued" : "Running"}
                    onClick={() => onNavigate({ name: "agent", id: r.id })} />
                ))}</BasedShowMore>
              )}
            </section> : null}
            <section className="panel-box" aria-label="Landed here" data-testid="project-landed">
              <strong>Landed here</strong>
              {d.landed.length === 0 ? <span className="t-desc">Task cards that end up in {p.name} appear here.</span> : (
                <BasedShowMore items={d.landed} limit={8} noun="items">{(shown) => (
                <ul className="plain-list">
                  {shown.map((l) => (
                    <li key={l.taskID}>
                      <span className="grow">{l.title}<span className="t-meta">{` · ${l.target}`}</span></span>
                      {l.pageID && state.titles.has(l.pageID) ? <button type="button" className="arc-link" onClick={() => onOpenPage(l.pageID!)}>Open</button> : null}
                    </li>
                  ))}
                </ul>)}</BasedShowMore>
              )}
            </section>
            {pages.length > 0 ? (
              <section className="panel-box" aria-label="Pages">
                <strong>Pages</strong>
                <BasedShowMore items={pages} limit={8} noun="pages">{(shown) => (
                <ul className="plain-list">
                  {shown.map((id) => <li key={id}><Icon name="page" size={14} /><span className="grow"><button type="button" className="arc-link" onClick={() => onOpenPage(id)}>{state.titles.get(id)}</button></span></li>)}
                </ul>)}</BasedShowMore>
              </section>
            ) : null}
            <section className="panel-box" aria-label="Connected to the project"><Connected client={client} id={p.id} title={p.name} /></section>
            {d.upNext.length ? <section className="panel-box" aria-label="Up next">
              <strong>Up next</strong>
              {d.upNext.length === 0 ? <span className="t-desc">Nothing planned.</span> : (
                <ul className="plain-list">
                  {d.upNext.map((s) => <li key={s.id}><span className="home-mono">{when(toMs(s.data.nextAt!), now)}</span><span className="grow">{s.name || s.data.prompt}</span></li>)}
                </ul>
              )}
            </section> : null}
            {canAssign ? <section key={p.id} ref={ask} aria-label={`Ask about ${p.name}`} style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
              <Composer client={client} showDetails={showDetails} hide={["agent", "compute", "permission"]} label={`Tell Based about ${p.name}`} inputID="project-ask" draftKey={"project-ask-" + p.id} placeholder={`Something for ${p.name}…`}
                onSubmit={async (text) => { await rt.submit(`For ${p.name}: ${text}`, { projectID: p.id }); setSentProject(p.id); }} />
              {sentProject === p.id ? <span className="t-meta" role="status">{`Request saved. Follow it on Home or in the project chat.`}</span> : null}
            </section> : null}
          </aside>
        </div>
        </div>
      </div>
    </div>
  );
}
