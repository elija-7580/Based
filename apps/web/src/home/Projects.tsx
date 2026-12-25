// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { projectSpentThisMonth, type AgentSnapshot, type domain } from "@based/brain";
import { homeList, homeModel } from "@based/brain/home";
import { BasedButton, BasedField, BasedMenu, BasedLinkRow, BasedPicker, BasedShowMore, BasedSwitcher } from "@based/ui/astryx";
import { Icon } from "../icons.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient, ShellState } from "../worker/client.js";
import { NewProject } from "./NewProject.js";
import { projectFlow } from "./branches.js";
import { ProjectEditDialog } from "./ProjectEditDialog.js";
import { useNow } from "./hooks.js";
import "./command.css";

const views = [
  { id: "all", label: "All" }, { id: "decide", label: "Needs you" },
  { id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" },
];
const money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

type Props = { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void };
export const Projects = guarded("Projects", ProjectsContent);
function ProjectsContent({ client, state, onNavigate }: Props) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(15000);
  const snap = state.agents;
  const error = useSnapshot(client, "agents", state.ready && !snap);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState("");
  const writable = state.status.state !== "readonly";
  useCreateIntent("project", () => setAdding(true), writable && !!snap);
  // Aufgaben je Projekt aus dem Tracker (22.12.2026, ein Projekt): dieselben Zähler wie auf der Projektseite.
  const [taskCounts, setTaskCounts] = useState<ReadonlyMap<string, domain.ProjectCounts>>(new Map());
  const projects = snap?.projects;
  useEffect(() => {
    if (!state.ready || !projects?.length) return;
    let live = true;
    client.agents<domain.ProjectView[]>({ op: "projectViews" })
      .then((views) => { if (live) setTaskCounts(new Map(views.flatMap((v) => (v.ref.kind === "agent" ? [[v.ref.id, v.counts] as const] : [])))); }, () => undefined);
    return () => { live = false; };
  }, [state.ready, client, projects, state.titles, state.outline]);
  const overview = useMemo(() => {
    if (!snap) return;
    const model = homeModel({ snapshot: snap, approvals: ui.approvals, active: ui.active, frame: "week", nowMs: now });
    const list = homeList({ model, nowMs: now });
    const byKey = new Map(list.items.map((it) => [it.key, it]));
    const byID = new Map(projectFlow(snap, list).map((p) => [p.id, p]));
    const runs = new Map<string, AgentSnapshot["runs"][number][]>();
    for (const run of snap.runs) {
      const id = run.data.projectID;
      if (!id) continue;
      const group = runs.get(id);
      if (group) group.push(run);
      else runs.set(id, [run]);
    }
    const rows = snap.projects.map((p) => {
      const branch = byID.get(p.id);
      const steps = branch?.steps ?? [];
      const needs = steps.filter((s) => byKey.get(s.key)?.group === "needs").length;
      const status = p.data.status === "done" && !steps.length ? "Done" : branch?.status ?? "Paused";
      return { p, steps, status, needs, rank: branch?.priority ?? 6, spent: projectSpentThisMonth(runs.get(p.id) ?? [], p.id, now) };
    }).sort((a, b) => a.rank - b.rank || b.p.updatedAt - a.p.updatedAt || a.p.name.localeCompare(b.p.name));
    return { rows, byKey };
  }, [snap, ui, now]);
  const editing = snap?.projects.find((p) => p.id === edit);
  const needle = search.trim().toLocaleLowerCase();
  const rows = overview?.rows.filter(({ p, needs, steps }) =>
    (filter === "all" || (filter === "decide" ? needs > 0 : p.data.status === filter))
    && (!needle || [p.name, p.data.goal, ...steps.map((s) => s.detail)].some((v) => v?.toLocaleLowerCase().includes(needle))));
  const chat = (p: AgentSnapshot["projects"][number]) => onNavigate({ name: "chat", projectID: p.id });
  return <div className="content portfolio" data-testid="projects">
    <section className="portfolio-inner">
      <AreaActions main={writable && !adding && !editing ? { label: "New project", onClick: () => setAdding(true) } : undefined} />
      {editing && writable ? <ProjectEditDialog key={editing.id} client={client} project={editing} onClose={() => setEdit("")} />
        : adding && writable ? <NewProject client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null}
      <div className="form-behind" hidden={writable && (adding || !!editing)}>
      <p className="t-desc portfolio-summary">{overview && overview.rows.some((r) => r.needs)
        ? "Start with the projects waiting for a decision." : "Track goals, follow the work and set limits for each project."}</p>
      {error ?? (!snap ? <p role="status">Loading projects…</p> : !snap.projects.length ?
        <section className="portfolio-start">
          <Icon name="folder" size={24} /><h2 className="t-section">What would you like to move forward?</h2>
          <p className="t-desc">Create a project, set its goal and give the main agent a first task. Set a budget before assigning paid work.</p>
        </section> : <>
        <div className="portfolio-tools">
          <BasedSwitcher label="Project status" items={views} value={filter} onChange={setFilter} />
          <div className="portfolio-filter"><BasedPicker label="Status" options={views} value={filter} onChange={setFilter} /></div>
          <span className="portfolio-search"><BasedField type="search" label="Find projects" labelHidden placeholder="Search goals and steps" value={search} onChange={setSearch} /></span>
        </div>
        {rows && !rows.length ? <section className="portfolio-start">
          <p className="t-desc">No matching projects.</p>
          <BasedButton label="Show all projects" onClick={() => { setSearch(""); setFilter("all"); }} />
        </section> : null}
        <BasedShowMore items={rows ?? []} limit={24} noun="projects">
          {(shown) => <ol className="portfolio-list">{shown.map(({ p, steps, needs, status, spent }) =>
            <li key={p.id} data-waiting={needs ? "" : undefined} className="portfolio-row">
              <div className="portfolio-title">
                <BasedLinkRow label={p.name} meta={status} icon={<Icon name={needs ? "ask" : "folder"} size={18} />} onClick={() => onNavigate({ name: "project", id: p.id })} />
                {/* Weiteres an einer Zeile steht überall im Menü rechts, geöffnet wird mit einem Klick auf den Namen. */}
                <BasedMenu label={"More for " + p.name} icon={<Icon name="more" size={18} />} variant="ghost" align="end" items={[
                  { label: "Open", onSelect: () => onNavigate({ name: "project", id: p.id }) },
                  { label: "Open chat", onSelect: () => chat(p) },
                  ...(writable ? [{ label: "Edit project…", description: "Goal, budget and permissions", onSelect: () => setEdit(p.id) }] : []),
                ]} />
              </div>
              <p className="t-desc portfolio-goal">{p.data.goal || "No goal set"}</p>
              {steps.length ? <div className="portfolio-work">
                <BasedShowMore items={steps} limit={2} noun="steps">{(current) => current.map((step) => {
                  const item = overview?.byKey.get(step.key);
                  const open = () => {
                    if (item?.runID) onNavigate({ name: "agent", id: item.runID });
                    else if (item?.pageID) onNavigate({ name: "page", id: item.pageID });
                    else chat(p);
                  };
                  return <BasedLinkRow key={step.key} label={step.detail} meta={step.status}
                    icon={<Icon name={item?.group === "needs" ? "ask" : "agent"} size={16} />} onClick={open} />;
                })}</BasedShowMore>
              </div> : null}
              <div className="portfolio-foot">
                {taskCounts.get(p.id)?.tasks ? <span className="t-meta" data-testid="project-task-count">
                  {`${taskCounts.get(p.id)!.openTasks} open ${taskCounts.get(p.id)!.openTasks === 1 ? "task" : "tasks"} · ${taskCounts.get(p.id)!.tasks - taskCounts.get(p.id)!.openTasks} done`}
                </span> : null}
                <span className="t-meta" title="Estimated API charges this month">
                  {p.data.budgetEUR === 0 ? "Paid runs off" : money.format(spent) + (p.data.budgetEUR !== undefined ? " of " + money.format(p.data.budgetEUR) : "") + " this month"}
                </span>
                <span className="t-meta">{p.data.autoReview ? "Auto review" : "Manual review"}</span>
              </div>
            </li>)}</ol>}
        </BasedShowMore>
      </>)}
      </div>
    </section>
  </div>;
}
