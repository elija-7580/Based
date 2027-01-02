// BSD-133 (Mockup v10, ProjectV10), neu am 24.12.2026 (Elija: „eher auch wieder wie so 'ne Seite … die man bearbeiten
// kann“, das Eingabefeld „wie bei Overview“): Das Projekt ist eine Seite in einer Spalte. Oben Name und Ziel (anklicken
// und schreiben), darunter Eigenschaften (Stand, Fortschritt, Budget, Prüfung) zum Ändern an der Stelle, „Now“ (was
// läuft oder wartet), der Text der Projektseite zum Schreiben, Aufgaben, Meilensteine, Verbundenes und der Verlauf.
// Das Eingabefeld an den Hauptagenten steht unten fest wie auf Home. Leere Abschnitte erklären sich nicht, sie fehlen.
import { sendProjectTurn } from "../chat/sendMainTurn.js";
import { guarded } from "../shell/ViewBoundary.js";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { changeProject, type ProjectPatch } from "./projectChange.js";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { hasAttachedDocument, MAIN_AGENT_ID, toMs, untouchedIssue, type domain, type ProjectStatus } from "@based/brain";
import { dayText, projectDetail, taskCard } from "@based/brain/home";
import { ProgressCircle, StatusCircle, circleOf, type CircleState } from "@based/ui";
import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "../icons.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { TaskAssignment } from "../team/TaskAssignment.js";
import { ActivePane } from "../shell/areaSidebar.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { RequestComposer } from "../components/RequestComposer.js";
import { EmbeddedPage } from "../components/Embedded.js";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { Connected } from "../components/Connected.js";
import { AreaActions } from "../shell/AreaActions.js";
import { BasedButton, BasedEditableText, BasedInlineName, BasedLinkRow, BasedMenu, BasedPropertyRow, BasedShowMore } from "@based/ui/astryx";
import { LoadFailure, useSnapshot } from "../shell/useSnapshot.js";
import { projectTaskRoute } from "../tasks/projectIntent.js";
import { RestoreProject, useDeleteProject } from "./deleteProject.js";
import { parseBudget, ProjectEditDialog } from "./ProjectEditDialog.js";
import { ProjectPlanRows } from "./ProjectPlanRows.js";
import { ProjectRoadmap } from "./ProjectRoadmap.js";
import { knownPriority } from "./projectOverview.js";
import { useNow, when } from "./hooks.js";
import "../team/team.css";
import "./home.css";
import "./projects.css";

const STATUS: Record<ProjectStatus, string> = { active: "Active", paused: "Paused", done: "Done" };
const TASK_CIRCLE: Record<domain.TaskPhase, CircleState> = { open: "open", active: "running", waiting: "open", review: "needs", done: "done", cancelled: "stopped", failed: "failed" };
const RUN_WORD: Record<string, string> = { needsYou: "Needs you", queued: "Queued", running: "Running" };
const eur = (n: number) => `${n.toFixed(2)} €`;
/** Ältere Aufträge von dieser Seite begannen mit „For <Projekt>:“; das Projekt steht schon darüber. */
const plain = (title: string, project: string) => title.startsWith(`For ${project}: `) ? title.slice(project.length + 6) : title;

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
  const [edit, setEdit] = useState<"name" | "goal" | "budget" | "target">();
  // „Project agent“ und „Priority“ stehen erst da, wenn etwas gewählt ist oder jemand gerade wählen will (je Projekt).
  const [choosing, setChoosing] = useState<{ id: string; what: "lead" | "priority" }>();
  const props = useRef<HTMLElement>(null);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState<string>();
  const body = useRef<HTMLDivElement>(null);
  const writable = state.status.state !== "readonly";
  const ask = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const { ask: askDelete, confirm: deleteConfirm } = useDeleteProject(client);
  const [assigning, setAssigning] = useState<{ to: "auto" }>();
  useEffect(() => setAssigning(undefined), [projectID]);
  const phone = useIsPhone();
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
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

  const loadError = useSnapshot(client, "agents", state.ready && !snap);

  // Aufgaben des Projekts aus dem Tracker: seine Option „Project“ – ausdrücklich verbunden oder mit eindeutig gleichem
  // Namen, ohne „Connect“ (22.12.2026, ein Projekt). Neu geholt, wenn sich Seiten, Zeilen oder das Projekt selbst
  // ändern; `tasksRev` nach „Choose…“ (nur bei mehreren Kandidaten).
  const [tasks, setTasks] = useState<domain.ProjectTasks>();
  const [tasksFailed, setTasksFailed] = useState(false);
  const [tasksRev, setTasksRev] = useState(0);
  const [linkError, setLinkError] = useState<string>();
  const projectRecord = snap?.projects.find((x) => x.id === projectID);
  useEffect(() => {
    if (!state.ready) return;
    let live = true;
    client.agents<domain.ProjectTasks | undefined>({ op: "projectTasks", id: projectID }).then((t) => { if (live) { setTasks(t); setTasksFailed(false); } }, () => { if (live) setTasksFailed(true); });
    return () => { live = false; };
  }, [state.ready, client, projectID, state.titles, state.outline, projectRecord, tasksRev]);

  if (!snap) return <div className="detail">{loadError ?? <p className="t-desc">Loading…</p>}</div>;
  const d = projectDetail(projectID, snap, now);
  if (!d) {
    const trashed = snap.trashedProjects?.find((x) => x.id === projectID);
    if (trashed) return (
      <div className="detail"><div className="detail-inner">
        <Heading level={1}>“{trashed.name}” is in the Trash</Heading>
        <span className="actions">
          {writable ? <RestoreProject client={client} project={trashed} /> : null}
          <BasedButton label="Open Trash" variant="ghost" onClick={() => onNavigate({ name: "trash" })} />
        </span>
      </div></div>
    );
    return (
      <div className="detail"><div className="detail-inner">
        <Heading level={1}>This project no longer exists</Heading>
        <span><Button label="Back to Home" variant="secondary" onClick={() => onNavigate({ name: "home" })} /></span>
      </div></div>
    );
  }
  const p = d.project;
  const lead = p.data.lead;
  const agent = lead && snap.agents?.find(a => a.id === lead.agentID);
  const team = lead?.squadID && snap.squads?.find(q => q.id === lead.squadID && q.data.leaderID === lead.agentID);
  const recipient = !lead ? "Main agent" : !agent || (lead.squadID && !team) ? "Choose agent" : team ? team.name + " · " + agent.name : agent.name;
  const canAssign = writable && p.data.status === "active";
  const fmtDay = (ms: number) => dayText(ms, "day");
  const option = tasks?.linked[0];
  const toTasks = (view?: "timeline") => {
    if (!option) return;
    onNavigate(projectTaskRoute(option.optionID, view));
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
  const update = (patch: ProjectPatch) => {
    setError(undefined);
    return changeProject(client, p, patch);
  };
  const say = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  // Wie weit: eine Aussage aus den Aufgaben. Läufe zählen nicht als Fortschritt, Meilensteine stehen in ihrem Abschnitt.
  const total = tasks ? tasks.open + tasks.done : 0;
  const spent = d.metrics[3]!;
  const budget = p.data.budgetEUR !== undefined ? `${spent.value} of ${eur(p.data.budgetEUR)} in ${spent.label.slice(7)}` : spent.value === eur(0) ? "" : `${spent.value} in ${spent.label.slice(7)}`;

  // Now: was auf dich wartet zuerst, dann was läuft, eingereiht oder geplant ist; dazu Aufträge, die der Hauptagent noch liest.
  const asked = snap.tasks.filter((t) => t.data.projectID === p.id && !["done", "filed", "undone", "delegated"].includes(t.data.state) && !untouchedIssue(t.data)).map((t) => ({ t, card: taskCard(t, snap.runs) }));
  const order = (st: string) => st === "needsYou" ? 0 : st === "running" ? 1 : 2;
  const running = [...d.running].sort((a, b) => order(a.data.status) - order(b.data.status));
  const hasNow = asked.length + running.length + d.upNext.length > 0;
  // Eine Eigenschaft steht da, sobald sie etwas sagt; die übrigen stehen unter „Add property“.
  const choosingNow = choosing?.id === p.id ? choosing.what : undefined;
  const leadShown = !!lead || choosingNow === "lead", budgetShown = !!budget || edit === "budget";
  const chooseProperty = (what: "lead" | "priority") => {
    setChoosing({ id: p.id, what });
    // Nach dem Menü, das hierher führte: das gibt seinen Fokus erst im nächsten Bild zurück
    requestAnimationFrame(() => requestAnimationFrame(() => props.current?.querySelector<HTMLElement>(`[data-testid=project-${what}] button`)?.click()));
  };
  const unset = !writable ? [] : [
    ...(leadShown ? [] : [{ label: "Project agent", onSelect: () => chooseProperty("lead") }]),
    ...(knownPriority(p.data.priority) || choosingNow === "priority" ? [] : [{ label: "Priority", onSelect: () => chooseProperty("priority") }]),
    ...(p.data.targetDay || edit === "target" ? [] : [{ label: "Target date", onSelect: () => setEdit("target") }]),
    ...(budgetShown ? [] : [{ label: "Monthly budget", onSelect: () => setEdit("budget") }]),
    ...(p.data.autoReview ? [] : [{ label: "Automatic review", description: "Based checks results first; uses the budget", onSelect: () => void update({ autoReview: true }).catch(say) }]),
  ];

  // Verlauf: was hier gelandet ist und was Agenten fertig gemeldet haben, jedes einmal, Neuestes zuerst
  const activity = [
    ...d.landed.map((l) => ({ id: "task:" + l.taskID, title: plain(l.title, p.name), meta: l.target.replace("→ ", "").replace(" → ", ", "), atMs: l.atMs, open: l.pageID && state.titles.has(l.pageID) ? () => onOpenPage(l.pageID!) : undefined })),
    ...d.updates.filter((u) => u.id.startsWith("run:")).map((u) => ({ id: u.id, title: plain(u.text, p.name), meta: "agent finished", atMs: u.atMs, open: () => onNavigate({ name: "agent", id: u.id.slice(4) }) })),
  ].sort((a, b) => b.atMs - a.atMs);

  const pageID = p.data.pageID && state.titles.has(p.data.pageID) ? p.data.pageID : undefined;
  const write = () => {
    // Wer inzwischen woanders schreibt, behält dort die Schreibmarke (Astra, E1-032).
    let moved = false;
    const typing = () => { moved = true; };
    window.addEventListener("beforeinput", typing, true);
    window.addEventListener("pointerdown", typing, true);
    const done = () => { window.removeEventListener("beforeinput", typing, true); window.removeEventListener("pointerdown", typing, true); };
    client.agents<string>({ op: "ensureProjectPage", id: p.id }).then(() => {
      // Der Editor erscheint mit der Seite; der Fokus folgt, sobald er da ist
      const take = (tries: number) => {
        // Die leere Seite hat noch keinen Block: ein Klick auf ihr Ende legt die erste Zeile an und setzt den Cursor
        const el = body.current?.querySelector<HTMLElement>("[contenteditable=true], [data-testid=block-editor-tail]");
        if (moved || !body.current) done();
        else if (el) { done(); el.click(); el.focus(); }
        else if (tries > 0) setTimeout(() => take(tries - 1), 80);
        else done();
      };
      take(25);
    }, (e: unknown) => { done(); say(e); });
  };
  const openTasks = (tasks?.tasks ?? []).filter((t) => t.phase !== "done" && t.phase !== "cancelled");
  const doneTasks = (tasks?.tasks ?? []).filter((t) => t.phase === "done" || t.phase === "cancelled");
  const taskRow = (t: domain.ProjectTaskRow) => (
    <BasedLinkRow key={t.id} label={t.title} meta={taskMeta(t)} onClick={() => onOpenPage(t.id)} icon={<StatusCircle state={TASK_CIRCLE[t.phase] ?? "open"} />} />
  );

  return (
    <div className="project-page project-overview" data-testid="project-detail">
      <div className="project-page-scroll">
      <div className="project-page-inner">
        <AreaActions main={canAssign && !assigning ? { label: "Assign task", icon: null, onClick: () => { if (phone) ask.current?.querySelector("textarea")?.focus(); else setAssigning({ to: "auto" }); } } : undefined}
          more={[
            ...(writable ? [{ label: "Edit project…", keys: ACTION_KEYS.edit, onSelect: () => setEditing(true) }] : []),
            { label: "Open chat", onSelect: () => onNavigate({ name: "chat", projectID: p.id }) },
            ...(pageID ? [{ label: "Open notes as a page", onSelect: () => onOpenPage(pageID) }] : []),
            ...(writable ? [{}, { label: "Delete project…", danger: true, onSelect: () => askDelete(p) }] : []),
          ]} />
        {deleteConfirm}
        {/* Bleibt stehen, auch wenn das Schreiben kurz gesperrt ist: darin steht Getipptes (Astra, E1-001). */}
        {editing ? <ProjectEditDialog client={client} devices={snap?.devices?.map(d => d.data.deviceID) ?? []} project={p} onClose={() => setEditing(false)} /> : null}
        <div className="form-behind project-page-flow" hidden={editing}>
          <header className="project-page-head">
            <span className="project-page-title">
              {edit === "name"
                ? <BasedInlineName label="Project name" value={p.name} testID="project-name" onClose={() => setEdit(undefined)} onSave={(name) => update({ name })} />
                : <Heading level={1}><BasedEditableText label="Name" value={p.name} onEdit={writable ? () => setEdit("name") : undefined} testID="project-name-text" /></Heading>}
              {edit === "goal"
                ? <BasedInlineName label="Goal" value={p.data.goal ?? ""} placeholder="What this project is for and when it's done" allowEmpty testID="project-goal" onClose={() => setEdit(undefined)} onSave={(goal) => update({ goal })} />
                : p.data.goal || writable ? <span className="project-subtitle"><BasedEditableText label="Goal" value={p.data.goal ?? ""} empty="Add a goal" onEdit={writable ? () => setEdit("goal") : undefined} testID="project-goal-text" /></span> : null}
            </span>
          </header>

          <section ref={props} className="project-page-props" aria-label="Properties" data-testid="project-properties">
            {leadShown ? <BasedPropertyRow label="Project agent" testID="project-lead">
              {writable ? <BasedMenu variant="ghost" label={recipient} items={[
                { label: "Main agent", disabled: !lead, onSelect: () => void update({ lead: null }).catch(say) },
                ...(snap.agents ?? []).map(a => ({ label: a.name, ...(a.data.model || a.data.role ? { description: a.data.model || a.data.role } : {}),
                  onSelect: () => void update({ lead: { agentID: a.id } }).catch(say) })),
                ...(snap.squads ?? []).flatMap(q => {
                  const leader = snap.agents?.find(a => a.id === q.data.leaderID);
                  return leader ? [{ label: q.name + " · " + leader.name,
                    onSelect: () => void update({ lead: { agentID: leader.id, squadID: q.id } }).catch(say) }] : [];
                }),
                { label: "Manage agents", onSelect: () => onNavigate({ name: "team" }) },
              ]} /> : <span>{recipient}</span>}
            </BasedPropertyRow> : null}
            <BasedPropertyRow label="Status">
              {writable
                ? <BasedMenu label={STATUS[p.data.status]} variant="ghost" items={(Object.keys(STATUS) as ProjectStatus[]).map((id) => ({ label: STATUS[id], disabled: id === p.data.status, onSelect: () => void update({ status: id }).catch(say) }))} />
                : <span>{STATUS[p.data.status]}</span>}
              {writable && p.data.status !== "active" ? <BasedButton variant="ghost" label="Reopen" onClick={() => void update({ status: "active" }).catch(say)} /> : null}
            </BasedPropertyRow>
            <ProjectPlanRows project={p} now={now} writable={writable} choosingPriority={choosingNow === "priority"} editingTarget={edit === "target"}
              onEditTarget={(editing) => setEdit(editing ? "target" : undefined)} update={update} onError={say} {...(phone ? {} : { mark: <Icon name="edit" size={16} /> })} />
            {total ? <BasedPropertyRow label="Progress" testID="project-progress"><ProgressCircle part={tasks!.done / total} size={18} /><span>{`${tasks!.done} of ${total} tasks done`}</span></BasedPropertyRow> : null}
            {budgetShown ? <BasedPropertyRow label="Budget">
              {edit === "budget"
                ? <BasedInlineName label="Monthly budget in euro" value={String(p.data.budgetEUR ?? "")} placeholder="No limit" inputMode="decimal" allowEmpty testID="project-budget" onClose={() => setEdit(undefined)}
                    onSave={(text) => { const v = parseBudget(text); if (v === undefined) throw new Error(`Enter an amount like 20 or 12.50.${p.data.budgetEUR === undefined ? "" : ` The limit is still ${eur(p.data.budgetEUR)}.`}`); return update({ budgetEUR: v }); }} />
                : <>
                    <BasedEditableText label="Budget" value={budget} onEdit={writable ? () => setEdit("budget") : undefined} testID="project-budget-text" {...(phone ? {} : { mark: <Icon name="edit" size={16} /> })} />
                    {writable && p.data.budgetEUR !== undefined ? <span className="quiet-action"><BasedButton variant="ghost" label="Remove limit" onClick={() => void update({ budgetEUR: null }).catch(say)} /></span> : null}
                  </>}
            </BasedPropertyRow> : null}
            {p.data.autoReview ? <BasedPropertyRow label="Review">
              {writable
                ? <BasedMenu label="Automatic" variant="ghost" items={[
                    { label: "Manual", description: "You look at each result", onSelect: () => void update({ autoReview: false }).catch(say) },
                    { label: "Automatic", description: "Based checks results first; uses the budget", disabled: true },
                  ]} />
                : <span>Automatic</span>}
            </BasedPropertyRow> : null}
            {unset.length ? <span className="project-page-add" data-testid="project-add-property"><BasedMenu label="Add property" variant="ghost" items={unset} /></span> : null}
            {error ? <p className="t-desc" role="alert">{error}</p> : null}
          </section>

          {hasNow ? <section className="project-page-section" aria-label="Now" data-testid="project-now">
            <h2 className="t-section">Now</h2>
            {running.map((r) => (
              <BasedLinkRow key={r.id} label={plain(r.data.title || r.name, p.name)} meta={"Agent · " + (RUN_WORD[r.data.status] ?? "Running")} icon={<StatusCircle state={circleOf(r.data.status)} />}
                onClick={() => onNavigate({ name: "agent", id: r.id })} />
            ))}
            {asked.map(({ t, card }) => (
              <BasedLinkRow key={t.id} label={plain(t.title || t.data.input, p.name)} icon={<StatusCircle state={card.phase === "question" || card.phase === "proposal" ? "needs" : t.data.state === "failed" ? "failed" : card.waiting ? "open" : "running"} />}
                meta={card.phase === "question" || card.phase === "proposal" ? "Needs you" : t.data.state === "failed" ? "Failed" : card.waiting ? `Waiting: ${card.waiting}` : "Main agent is on it"}
                onClick={() => onNavigate({ name: "chat", projectID: p.id })} />
            ))}
            {d.upNext.map((s) => (
              <BasedLinkRow key={s.id} label={s.name || s.data.prompt} meta={`Planned ${when(toMs(s.data.nextAt!), now)}`} icon={<StatusCircle state="open" />} onClick={() => onNavigate({ name: "chat", projectID: p.id })} />
            ))}
          </section> : null}

          {pageID
            ? <section ref={body} className="project-page-body" aria-label="Notes" data-testid="project-body"><EmbeddedPage client={client} pageID={pageID} editable={writable} onOpenPage={onOpenPage} /></section>
            : writable ? <section ref={body} className="project-page-body" aria-label="Notes" data-testid="project-body">
                <BasedEditableText label="Notes" value="" empty="Write something…" onEdit={write} testID="project-write" />
              </section> : null}

          {tasksFailed ? <LoadFailure label="the tasks of this project" retry={() => setTasksRev((n) => n + 1)} /> : null}
          {tasks && (option || candidates.length) ? <section className="project-page-section" aria-label="Tasks" data-testid="project-tasks">
            <span className="project-page-sectionhead">
              <h2 className="t-section">Tasks</h2>
              {option ? <BasedButton variant="ghost" label="Open in Tasks" onClick={() => toTasks()} /> : null}
              {candidates.length && writable ? <BasedMenu label="Choose…" align="end" items={candidates.map((c, i) => ({
                label: sameTitles ? `${c.name} · ${c.trackerTitle} (${i + 1})` : `${c.name} · ${c.trackerTitle}`, onSelect: () => choose(c),
              }))} /> : null}
            </span>
            {candidates.length ? <p className="t-desc">{`More than one project is named “${candidates[0]!.name}”. Choose the one that belongs here.`}</p> : null}
            {linkError ? <p className="t-desc" role="alert">{linkError}</p> : null}
            <BasedShowMore items={openTasks} limit={12} noun="tasks">{(shown) => shown.map(taskRow)}</BasedShowMore>
            {doneTasks.length ? <BasedLinkRow label={`${doneTasks.length} done`} expanded={showDone} onClick={() => setShowDone((v) => !v)} icon={<StatusCircle state="done" />} testID="project-tasks-done" /> : null}
            {showDone ? <BasedShowMore items={doneTasks} limit={12} noun="tasks">{(shown) => shown.map(taskRow)}</BasedShowMore> : null}
          </section> : null}

          {/* Leere Abschnitte bestehen nur aus ihrer Aktion und stehen zusammen in einer Zeile (projects.css). */}
          <div className="project-page-more">
          {tasks ? <ProjectRoadmap client={client} projectID={p.id} writable={writable} refresh={tasks}
            onOpenTask={onOpenPage} onOpenTimeline={option ? () => toTasks("timeline") : undefined} /> : null}

          <section className="project-page-section project-page-connected" aria-label="Connected to the project">
            <Connected client={client} id={p.id} title={p.name} empty="" readOnly={!writable}
              hide={(c) => c.type === "run" || c.type === "request" || c.id === pageID || (c.type === "task" && !!tasks?.tasks.some((t) => t.id === c.id))} />
          </section>
          </div>

          {activity.length ? <section className="project-page-section" aria-label="Activity" data-testid="project-landed">
            <h2 className="t-section">Activity</h2>
            <BasedShowMore items={activity} limit={5} noun="entries">{(shown) => shown.map((a) => a.open
              ? <BasedLinkRow key={a.id} label={a.title} meta={`${a.meta} · ${when(a.atMs, now)}`} onClick={a.open} icon={<StatusCircle state="done" />} />
              : <span key={a.id} className="project-page-entry"><StatusCircle state="done" /><span className="project-page-entrytitle">{a.title}</span><span className="t-meta">{`${a.meta} · ${when(a.atMs, now)}`}</span></span>)}</BasedShowMore>
          </section> : null}
        </div>
      </div>
      </div>

      {/* Am Rechner steht hier kein eigenes Feld mehr (Elijá, 28.12.2026): Der Hauptagent unten rechts kennt das offene Projekt. */}
      {/* Pausiert oder fertig: das sagt der Stand oben, mit „Reopen“ daneben. */}
      {!editing && (assigning ? canAssign || !writable : canAssign && phone) ? (
        <div className="project-page-dock" ref={ask} key={p.id}>
          {assigning
            // Dasselbe Formular wie unter Agents, an der Stelle des Eingabefelds, mit diesem Projekt (Astra, 26.12.2026, Befund 13)
            ? <TaskAssignment client={client} snap={snap} projectID={p.id} requested={assigning} ready={ui.ready} readOnly={!writable} onNavigate={onNavigate}
                onAssigned={() => setAssigning(undefined)} onCancel={() => setAssigning(undefined)} />
            : <RequestComposer snap={snap} projectID={p.id} client={client} showDetails={showDetails} label={`Tell Based about ${p.name}`} inputID="project-ask" draftKey={"project-ask-" + p.id} placeholder="Give this project a next step…"
                onSubmit={async (text) => {
                  if (lead || hasAttachedDocument(text)) await sendProjectTurn(client, p.id, text, lead ?? { agentID: MAIN_AGENT_ID });
                  else await rt.submit(text, { projectID: p.id });
                }} />}
        </div>
      ) : null}
    </div>
  );
}
