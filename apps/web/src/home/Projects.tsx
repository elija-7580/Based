// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

//
// Projekte als dichte Liste (25.12.2026): je Zeile Name und Ziel, was als Nächstes dran ist, wer daran sitzt und wie weit
// es ist. Alles kommt aus denselben Zahlen wie die Projektseite; Budget steht nur da, wo eines gesetzt ist.
import { openApprovals } from "./openApprovals.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { projectSpentThisMonth, type AgentSnapshot } from "@based/brain";
import { homeList, homeModel } from "@based/brain/home";
import { BasedButton, BasedEmpty, BasedField, BasedMenu, BasedLinkRow, BasedPicker, BasedShowMore, BasedSwitcher } from "@based/ui/astryx";
import { ProgressCircle } from "@based/ui";
import { Icon } from "../icons.js";
import { EmptyDesk } from "../screens/Desk.js";
import { nativeScreens } from "../mobile/nativeScreens.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { projectHomeHidden, projectHomePins, savedProjectViews, type SavedProjectView } from "../shell/storage.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { LoadFailure, useSnapshot } from "../shell/useSnapshot.js";
import { guarded } from "../shell/ViewBoundary.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { StoreClient, ShellState } from "../worker/client.js";
import { NewProject } from "./NewProject.js";
import { projectFlow } from "./branches.js";
import { formatDay } from "./milestoneDay.js";
import { compareProjects, DEFAULT_SORT, knownPriority, pinToHome, PRIORITY_LABEL, PROJECT_SORTS, sameView, targetMissed, type ProjectColumnID } from "./projectOverview.js";
import { ProjectProperties, SaveViewForm } from "./ProjectViewPanels.js";
import { useProjectViews } from "./useProjectViews.js";
import type { ProjectsWork } from "./mapSteps.js";
import { useDeleteProject } from "./deleteProject.js";
import { changeProject } from "./projectChange.js";
import { ProjectEditDialog } from "./ProjectEditDialog.js";
import { useNow } from "./hooks.js";
import "./command.css";
import "./projects.css";

const layouts = [{ id: "table", label: "Table" }, { id: "list", label: "List" }, { id: "grouped", label: "List by status" }, { id: "board", label: "Board" }];
const THEN = "then:";
const stages = [{ id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" }] as const;
const views = [
  { id: "all", label: "All" }, { id: "decide", label: "Needs you" },
  { id: "active", label: "Active" }, { id: "paused", label: "Paused" }, { id: "done", label: "Done" },
];
/** In der dichten Zeile steht das Jahr nur, wenn es nicht das laufende ist. */
const shortDay = (day: string) => formatDay(day).replace(", " + new Date().getFullYear(), "");
/** Priorität und Zieltag einer Zeile; was nicht gesetzt oder ausgeblendet ist, steht nicht da. */
function plannedFacts(p: AgentSnapshot["projects"][number], now: number, shows: (column: ProjectColumnID) => boolean): string[] {
  const priority = shows("priority") ? knownPriority(p.data.priority) : undefined, day = shows("target") ? p.data.targetDay : undefined;
  return [
    ...(priority ? [PRIORITY_LABEL[priority] + " priority"] : []),
    ...(day ? [(targetMissed(p, new Date(now)) ? "Overdue since " : "Target ") + shortDay(day)] : []),
  ];
}
const money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });

type Props = { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void };
export const Projects = guarded("Projects", ProjectsContent);
function ProjectsContent({ client, state, onNavigate }: Props) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const now = useNow(15000);
  const snap = state.agents;
  const error = useSnapshot(client, "agents", state.ready && !snap);
  const phone = useIsPhone();
  const native = nativeScreens();
  const view = useProjectViews();
  const { current, shows, setFilter, setSearch } = view;
  const { filter, search, sort, secondary } = current;
  // SwiftUI presents one card per project. Saved filters, ordering and hidden properties still apply.
  const layout = native ? "table" : current.layout;
  const grouped = layout === "board" || layout === "grouped";
  const [panel, setPanel] = useState<"save" | "properties">();
  const viewsMenu = useRef<HTMLSpanElement>(null);
  const closePanel = () => { setPanel(undefined); viewsMenu.current?.querySelector("button")?.focus(); };
  const saved = useSyncExternalStore(savedProjectViews.subscribe, savedProjectViews.get);
  const hidden = useSyncExternalStore(projectHomeHidden.subscribe, projectHomeHidden.get);
  const pins = useSyncExternalStore(projectHomePins.subscribe, projectHomePins.get);
  const viewItem = (each: SavedProjectView) => ({ label: each.name, onSelect: () => { view.apply(each); setPanel(undefined); }, ...(sameView(each, current) ? { checked: true } : {}) });
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState("");
  const { ask: askDelete, confirm: deleteConfirm } = useDeleteProject(client);
  const writable = state.status.state !== "readonly";
  useCreateIntent("project", () => setAdding(true), writable && !!snap);
  // Aufgaben je Projekt aus dem Tracker (22.12.2026, ein Projekt): dieselben Zahlen wie auf der Projektseite und Home.
  const [work, setWork] = useState<ProjectsWork>();
  const [workFailed, setWorkFailed] = useState(false);
  const [workRev, setWorkRev] = useState(0);
  const projects = snap?.projects;
  useEffect(() => {
    if (!state.ready || !projects?.length) return;
    let live = true;
    client.agents<ProjectsWork>({ op: "projectsWork" }).then((w) => { if (live) { setWork(w); setWorkFailed(false); } }, () => { if (live) setWorkFailed(true); });
    return () => { live = false; };
  }, [state.ready, client, projects, state.titles, state.outline, workRev]);
  const overview = useMemo(() => {
    if (!snap) return;
    const model = homeModel({ snapshot: snap, approvals: openApprovals(snap, ui.approvals), active: ui.active, frame: "week", nowMs: now });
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
      return { p, steps, needs, rank: branch?.priority ?? 6, spent: projectSpentThisMonth(runs.get(p.id) ?? [], p.id, now) };
    }).sort((a, b) => a.rank - b.rank || b.p.updatedAt - a.p.updatedAt || a.p.name.localeCompare(b.p.name));
    return { rows, byKey };
  }, [snap, ui, now]);
  const editing = snap?.projects.find((p) => p.id === edit);
  const needle = search.trim().toLocaleLowerCase();
  type Row = NonNullable<typeof overview>["rows"][number];
  const rows = overview?.rows.filter(({ p, needs, steps }) =>
    (filter === "all" || (filter === "decide" ? needs > 0 : p.data.status === filter))
    && (!needle || [p.name, p.data.goal, ...steps.map((s) => s.detail), ...(work?.[p.id]?.open ?? []).flatMap((t) => [t.title, ...t.assignees])].some((v) => v?.toLocaleLowerCase().includes(needle))))
    .sort(compareProjects(sort, secondary, (id) => work?.[id]?.open.length ?? 0));
  // Spalten, in denen nichts steht, gibt es nicht: weder „People“ ohne jemanden noch ein Kopf über lauter Namen.
  const peopleShown = shows("people") && !!rows?.some(({ p }) => work?.[p.id]?.open.some((t) => t.assignees.length));
  // Stand, Status, Priorität, Zieltag und Budget teilen sich eine Spalte: oben das Erste, das eine Zeile davon hat.
  const details = ({ p, spent }: Row): string[] => {
    const open = work?.[p.id]?.open.length ?? 0, done = work?.[p.id]?.doneIDs.length ?? 0;
    // „Active“ ist das Übliche und steht nicht da; was läuft oder wartet, sagt der nächste Schritt daneben.
    const stage = grouped || !shows("status") || p.data.status === "active" ? "" : stages.find((s) => s.id === p.data.status)?.label ?? "";
    const budget = !shows("budget") ? "" : p.data.budgetEUR !== undefined ? `${money.format(spent)} of ${money.format(p.data.budgetEUR)}` : spent > 0 ? money.format(spent) + " this month" : "";
    return [shows("tasks") && open + done ? `${done} of ${open + done} done` : "", stage, ...plannedFacts(p, now, shows), budget].filter(Boolean);
  };
  const detailsShown = (["tasks", "status", "priority", "target", "budget"] as const).some(shows);
  const hasDetail = (row: Row) => peopleShown || details(row).length > 0
    || (shows("next") && (row.steps.length > 0 || !!row.p.data.milestones?.length || !!work?.[row.p.id]?.open.length));
  const chat = (p: AgentSnapshot["projects"][number]) => onNavigate({ name: "chat", projectID: p.id });
  const togglePin = (p: AgentSnapshot["projects"][number]) => {
    const stillHidden = projectHomeHidden.latest().filter((id) => id !== p.id);
    projectHomeHidden.set(stillHidden);
    const before = projectHomePins.latest();
    if (before.includes(p.id)) return projectHomePins.set(before.filter((id) => id !== p.id));
    const visible = (snap?.projects ?? []).filter((each) => each.data.status === "active" && !stillHidden.includes(each.id));
    const { pins: next, replaced } = pinToHome(before, p.id, new Set(visible.map((each) => each.id)));
    projectHomePins.set(next);
    const names = visible.filter((each) => replaced.includes(each.id)).map((each) => `“${each.name}”`);
    if (names.length) client.showNotice(`Home keeps three pinned projects. Unpinned ${names.join(" and ")}.`);
  };
  return <div className="content portfolio" data-testid="projects">
    <section className="portfolio-inner">
      {deleteConfirm}
      <AreaActions main={writable && !adding && !editing ? { label: "New project", onClick: () => setAdding(true) } : undefined} />
      {/* Auch wenn das Schreiben kurz gesperrt ist, bleibt das Formular stehen: darin steht Getipptes (Astra, E1-001). */}
      {editing ? <ProjectEditDialog key={editing.id} client={client} devices={snap?.devices?.map(d => d.data.deviceID) ?? []} project={editing} onClose={() => setEdit("")} />
        : adding ? <NewProject client={client} onClose={() => setAdding(false)} onOpen={(id) => { setAdding(false); onNavigate({ name: "project", id }); }} /> : null}
      <div className="form-behind" hidden={adding || !!editing}>
      {error ?? (!snap ? <p role="status">Loading projects…</p> : !snap.projects.length ?
        <BasedEmpty testID="projects-empty" figure={<EmptyDesk area="projects" />} title="No projects yet"
          description="A project keeps a goal, its tasks and its agents together."
          {...(writable ? { action: { label: "New project", onClick: () => setAdding(true) } } : {})} /> : <>
        <div className="portfolio-tools">
          <BasedSwitcher label="Project status" items={views} value={filter} onChange={setFilter} />
          <div className="portfolio-filter"><BasedPicker label="Status" options={views} value={filter} onChange={setFilter} {...(native ? {} : { defaultValue: "all", emptyLabel: "Status" })} /></div>
          {native ? (saved.length > 0 && <BasedMenu label="Views" align="end" items={saved.map(viewItem)} />) : <>
            <BasedPicker label="Layout" options={layouts} value={layout} defaultValue="table" emptyLabel="Layout" onChange={view.setLayout} />
            {/* Ein Menü für beide Stufen der Reihenfolge, jede mit ihrem Häkchen. */}
            <BasedPicker label="Sort" options={[...PROJECT_SORTS, ...PROJECT_SORTS.filter(s => s.id !== sort).map(s => ({ id: THEN + s.id, label: "Then by " + s.label,
              ...(secondary === s.id ? { checked: true } : {}) }))]} value={sort} defaultValue={DEFAULT_SORT} emptyLabel="Sort" onChange={next =>
              next.startsWith(THEN) ? view.setSecondary(next.slice(THEN.length)) : view.setSort(next)} />
            <span className="portfolio-views" ref={viewsMenu}><BasedMenu label="Views" align="end" items={[
              ...saved.map(viewItem),
              { label: "Save view…", onSelect: () => setPanel("save") },
              {},
              { label: "Properties…", onSelect: () => setPanel("properties") },
            ]} /></span>
          </>}
          <span className="portfolio-search"><BasedField type="search" label="Find projects" labelHidden placeholder="Search" value={search} onChange={setSearch} /></span>
        </div>
        {native ? null : panel === "save" ? <SaveViewForm current={current} applied={view.applied} onApplied={view.setApplied} onClose={closePanel} />
          : panel === "properties" ? <ProjectProperties layout={layout} shows={shows} onShow={view.showColumn} onClose={closePanel} /> : null}
        {rows && !rows.length ? <section className="portfolio-start">
          <p className="t-desc">No matching projects.</p>
          <BasedButton label="Show all projects" onClick={() => { setSearch(""); setFilter("all"); }} />
        </section> : null}
        {workFailed ? <LoadFailure label="the tasks of your projects" retry={() => setWorkRev((n) => n + 1)} /> : null}
        {rows?.length ? <BasedShowMore items={rows} limit={grouped ? Math.max(24, rows.length) : 24} noun="projects">
          {(shown) => {
            const renderRow = (row: Row) => {
              const { p, steps, needs } = row;
              const tasks = work?.[p.id];
              const open = tasks?.open ?? [], done = tasks?.doneIDs.length ?? 0, total = open.length + done;
              const people = [...new Set(open.flatMap((t) => t.assignees))];
              const milestone = (p.data.milestones ?? []).filter((m) => m.doneAt === undefined).sort((a, b) => a.day.localeCompare(b.day))[0];
              // Zuerst, was auf eine Entscheidung wartet oder läuft; sonst die Aufgabe, die als Nächstes fällig ist.
              const step = steps.find((x) => x.status !== "Result"), task = open[0];
              const item = step && overview?.byKey.get(step.key);
              const next = step ? {
                label: step.detail, meta: item?.runID && !phone ? "Agent · " + step.status : step.status, icon: <Icon name={needs ? "ask" : "agent"} size={16} />,
                open: () => item?.runID ? onNavigate({ name: "agent", id: item.runID }) : item?.pageID ? onNavigate({ name: "page", id: item.pageID }) : chat(p),
              } : task ? {
                label: task.title, meta: task.dueDay ? "Due " + shortDay(task.dueDay) : task.status ?? "", icon: <Icon name="tasks" size={16} />,
                open: () => onNavigate({ name: "page", id: task.id }),
              } : undefined;
              const [stand, ...meta] = details(row);
              return <li key={p.id} data-waiting={needs ? "" : undefined} className="portfolio-row" data-testid="project-row">
                <div className="portfolio-name">
                  <BasedLinkRow label={p.name} icon={<ProgressCircle part={total ? done / total : p.data.status === "done" ? 1 : 0} size={16} />} onClick={() => onNavigate({ name: "project", id: p.id })} />
                  {p.data.goal && shows("goal") ? <p className="t-desc portfolio-goal" title={p.data.goal}>{p.data.goal}</p> : null}
                </div>
                {shows("next") && <div className="portfolio-next" data-testid="project-next">
                  {next ? <BasedLinkRow label={next.label} icon={next.icon} onClick={next.open} /> : null}
                  {next?.meta || milestone ? <span className="t-meta portfolio-sub">{[next?.meta, milestone ? `${milestone.name} ${shortDay(milestone.day)}` : ""].filter(Boolean).join(" · ")}</span> : null}
                </div>}
                {peopleShown && <span className="portfolio-people t-ui" data-testid="project-people" title={people.join(", ")}>
                  {people.length ? <><span>{people[0]}</span>{people.length > 1 ? <span className="t-meta">+{people.length - 1}</span> : null}</> : null}
                </span>}
                {detailsShown && <div className="portfolio-progress">
                  {stand ? <span className="t-ui" data-testid="project-task-count">{stand}</span> : null}
                  {meta.length ? <span className="t-meta">{meta.join(" · ")}</span> : null}
                </div>}
                {/* Weiteres an einer Zeile steht überall im Menü rechts, geöffnet wird mit einem Klick auf den Namen. */}
                <BasedMenu label={"More for " + p.name} icon={<Icon name="more" size={18} />} variant="ghost" align="end" items={[
                  { label: "Open", onSelect: () => onNavigate({ name: "project", id: p.id }) },
                  { label: "Open chat", onSelect: () => chat(p) },
                  ...(!native && p.data.status === "active" ? [
                    { label: pins.includes(p.id) ? "Unpin from Home" : "Pin to Home", onSelect: () => togglePin(p) },
                    { label: hidden.includes(p.id) ? "Show on Home" : "Hide from Home", onSelect: () => {
                      const others = projectHomeHidden.latest().filter(id => id !== p.id);
                      projectHomeHidden.set(hidden.includes(p.id) ? others : [...others, p.id]);
                    } },
                  ] : []),
                  ...(writable && grouped ? stages.filter(s => s.id !== p.data.status).map(stage => ({
                    label: "Move to " + stage.label, onSelect: () => {
                      void changeProject(client, p, { status: stage.id })
                        .catch((e: unknown) => client.showNotice(e instanceof Error && e.message ? e.message : "Could not move this project. Check its current status and try again."));
                    },
                  })) : []),
                  ...(writable ? [{ label: "Edit project…", onSelect: () => setEdit(p.id) }, {}, { label: "Delete project…", danger: true, onSelect: () => askDelete(p) }] : []),
                ]} />
              </li>;
            };
            return <div data-portfolio={layout === "grouped" ? "list" : layout} data-next={shows("next") ? "show" : "hide"} data-people={peopleShown ? "show" : "hide"} data-details={detailsShown ? "show" : "hide"}>
              {grouped ? <div className={layout === "board" ? "portfolio-board" : undefined}>{stages.filter(s => filter === "all" || filter === "decide" || filter === s.id).map(stage => {
                const group = shown.filter(row => row.p.data.status === stage.id);
                if (!group.length && layout === "grouped") return null;
                return <section key={stage.id} aria-label={stage.label}>
                  <h3 className="t-label">{stage.label}{group.length ? <span className="t-meta"> {group.length}</span> : null}</h3>
                  <ol className="portfolio-list">{group.map(renderRow)}</ol>
                </section>;
              })}</div> : <>
                {layout === "table" && shown.some(hasDetail) && <div className="portfolio-cols t-meta" aria-hidden="true"><span>Project</span>{shows("next") && <span>Next</span>}{peopleShown && <span>People</span>}{detailsShown && <span>{shows("tasks") ? "Progress" : "Details"}</span>}</div>}
                <ol className="portfolio-list">{shown.map(renderRow)}</ol>
              </>}
            </div>;
          }}
        </BasedShowMore> : null}
      </>)}
      </div>
    </section>
  </div>;
}
