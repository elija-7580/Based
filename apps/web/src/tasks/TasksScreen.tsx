// Bereich „Tasks“ (Elija 11.12.2026, Stand wie Macro): oben der Aufgaben-Tracker des Workspaces (./TaskTracker.tsx –
// Status, Priorität, Projekte, Zuständige inklusive Agenten; Liste, Board, Gantt, Kalender), daneben „Requests“:
// BSD-195/196/160: schlichte Auftragsliste zum Testen des Agenten-Kerns – Eingabe wird sofort eine Karte
// („Received“), dann Plan, Rückfrage-Knöpfe, Vorschlag bestätigen, Undo, Try again; Unteragenten mit Kosten und
// Freigaben. Die eigentliche Startseite (Zeitbogen, fliegende Karten; BSD-162/197) baut darauf auf.
import { settleApproval } from "../home/settleApproval.js";
import { ApprovalDetails, askedPage } from "../home/ApprovalDetails.js";
import { ApprovalRequest } from "../home/ApprovalRequest.js";
import { openApprovals } from "../home/openApprovals.js";
import { askingAgent } from "../home/RunApproval.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { dateAndTime } from "../shell/format.js";
import { toMs, actionLabel, budgetLevel, usdToEUR, resultLine, graphWaves, formatEUR, INBOX_PAGE_ID, isTrashPlan, type Decision, type domain, type Rec, type RunData, type TaskState, type TaskView } from "@based/brain";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { BasedButton, BasedNavRow, BasedPicker, BasedSwitcher } from "@based/ui/astryx";
import { WorkflowDialog } from "./WorkflowDialog.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { Icon } from "../icons.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useAreaView } from "../shell/areaView.js";
import { AreaSection, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { needsUser, taskRetryBlock, untouchedIssue } from "@based/brain";
import type { NativeListFrame } from "../mobile/NativeList.js";
import { approvalSentence } from "@based/brain/home";
import { tasksRuntime } from "./runtime.js";
import { IssuesBoard } from "./IssuesBoard.js";
import { isIssue, openIssues } from "./issues.js";
import { projectScope, TaskTracker, type TrackerNav } from "./TaskTracker.js";
import { projectTaskPlace, projectTaskRoute } from "./projectIntent.js";
import "./tasks.css";
import { PlanGraphSteps } from "./PlanGraphSteps.js";
import { aiSetting } from "../shell/ai.js";
import { requestCreate, useCreateIntent } from "../shell/createIntent.js";
import { holdTyping } from "../shell/holdTyping.js";

type Tab = "tasks" | "issues" | "requests";
const asTab = (id: string | undefined): Tab => (id === "requests" || id === "issues" ? id : "tasks");

export function TasksScreen({ request, client, state, onReview, onOpenProject }: {
  /** Dieser Auftrag aus der Adresse (#tasks/<id>): „Requests“ geht auf, seine Karte ist markiert. */
  request?: string | undefined;
  onReview: (id: string) => void; client: StoreClient; state: ShellState;
  /** Zur Projektseite (Home) eines Projekts, das auch hier als Option „Project“ steht. */
  onOpenProject?: (id: string) => void;
}) {
  // Ohne KI (Schalter in Einstellungen) bleibt Tasks da; es fehlen nur Requests und Workflow, die von Agenten handeln.
  const ai = useSyncExternalStore(aiSetting.subscribe, aiSetting.get);
  // Liste, Issues, Requests und ein gefiltertes Projekt stehen in der Adresse: Zurück geht durch sie.
  const place = useAreaView();
  const picked = asTab(place.at ?? (request ? "requests" : undefined));
  // GitHub-Issues gibt es erst, wenn der Server welche geholt hat (Verbindung GitHub).
  const hasIssues = (state.agents?.tasks ?? []).some(isIssue);
  // Die Aufgabenliste ist begrenzt, die Zuordnung der Projektzeilen ist vollständig.
  const hasBacklog = hasIssues || !!state.agents?.issueRows?.length;
  const writable = state.status.state !== "readonly";
  const tab: Tab = !ai || (picked === "issues" && !hasIssues) ? "tasks" : picked;
  const [count, setCount] = useState<string>();
  const [nav, setNav] = useState<TrackerNav>();
  const [showIssues, setShowIssues] = useState(false);
  const [workflow, setWorkflow] = useState(false);
  // Projekt aus der Leiste: filtert alle Ansichten (wie ein Projekt bei Macro); nochmal klicken hebt auf.
  const intent = projectTaskPlace(place.at);
  const project = intent?.optionID;
  const setProject = (id: string | undefined, opts?: { settle?: boolean }) => place.go(id === undefined ? undefined : projectTaskRoute(id).at, opts);
  const known = nav?.projects.some((p) => p.id === project) ? project : undefined;
  // Erst wenn die Projektspalte geladen und die Auswahl gefunden ist, darf eine Aufgabe entstehen.
  const resolved = !project || !!known;
  const missing = !!nav && !resolved;
  // W öffnet den Workflow (wer bei welchem Status an der Aufgabe arbeitet)
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive || !ai || !writable || !resolved) return;
    if (tab !== "tasks") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key !== "w" || ownsPlainKeys(e.target)) return;
      if ((e.target as HTMLElement | null)?.closest?.("[role=dialog], [data-testid=row-peek]")) return;
      e.preventDefault();
      setWorkflow(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, paneActive, ai, writable, resolved]);
  // Mit gewähltem Projekt zählt der Kopf nur dessen offene Aufgaben.
  const chosen = nav?.projects.find((p) => p.id === known);
  const scopeName = hasBacklog ? showIssues ? "All tasks" : "Personal" : "All projects";
  const shownCount = chosen ? (chosen.open ? `${chosen.open} open` : undefined) : hasBacklog ? [scopeName, count].filter(Boolean).join(" · ") : count;
  const scope = useMemo(() => (known && nav?.projectProperty ? projectScope(nav.projectProperty, known) : undefined), [known, nav?.projectProperty]);
  // Ein Projekt (22.12.2026): eine Option, die zu einem Agenten-Projekt gehört (ausdrücklich oder über den eindeutigen
  // Namen), ist dasselbe Projekt wie auf Home – sie trägt dessen Zeichen und führt über „More“ dorthin.
  const [owners, setOwners] = useState<ReadonlyMap<string, string>>(new Map());
  const optionKey = nav?.projects.map((p) => p.id + ":" + p.name).join("|") ?? "";
  const agentProjects = state.agents?.projects;
  useEffect(() => {
    if (!state.ready || !optionKey) return;
    let live = true;
    client.agents<ReturnType<domain.ProjectLinks["all"]>>({ op: "projectLinks" })
      .then((l) => { if (live) setOwners(new Map(l.map((x) => [x.optionID, x.projectID]))); }, () => undefined);
    return () => { live = false; };
  }, [state.ready, client, optionKey, agentProjects]);
  const ownerOf = (optionID: string | undefined) => {
    const id = optionID ? owners.get(optionID) : undefined;
    return id ? agentProjects?.find((p) => p.id === id) : undefined;
  };
  const chosenProject = onOpenProject ? ownerOf(known) : undefined;
  const waiting = (state.agents?.tasks ?? []).filter((t) => needsUser(t.data.state) && !isIssue(t)).length;
  const sideShown = useAreaSidebarShown();
  const pick = (id: string) => place.go(asTab(id) === "tasks" ? undefined : id);
  // Von der Projektseite: dieses Projekt filtern und, falls gewünscht, gleich den Gantt zeigen (projectIntent.ts).
  useEffect(() => {
    if (!paneActive || !intent?.view || !nav || !known) return;
    const v = nav.views.find(x => x.type === intent.view);
    if (v) nav.show(v.id);
    // Replace the one-off layout request without adding an extra Back step.
    setProject(known, { settle: true });
  }, [paneActive, intent?.view, nav, known]);
  const [creating, setCreating] = useState(false);
  useCreateIntent("task", () => {
    if (!writable || !resolved) return;
    if (tab !== "tasks") pick("tasks");
    setCreating(true);
  }, paneActive);
  const tabs = [{ id: "tasks", label: "Tasks" }, ...(hasIssues ? [{ id: "issues", label: "Issues" }] : []), { id: "requests", label: waiting ? `Requests · ${waiting}` : "Requests" }];
  const native: NativeListFrame = {
    page: "tasks", title: "Tasks", detail: [chosen?.name, shownCount].filter(Boolean).join(" · "), ...(ai ? { tabs, tab, onTab: pick } : {}),
    scopes: [{ id: "", label: scopeName }, ...(nav?.projects.map((p) => ({ id: p.id, label: p.open ? `${p.name} · ${p.open}` : p.name })) ?? [])], scope: known ?? "", onScope: (id) => setProject(id || undefined),
  };
  const showPicker = tab === "tasks" && resolved && (hasBacklog || !!nav?.projects.length);
  const scopeOptions = [
    ...(hasBacklog ? [{ id: "personal", label: "Personal" }, { id: "all", label: "All tasks" }] : [{ id: "personal", label: "All projects" }]),
    ...(nav?.projects.map((p) => ({ id: projectTaskRoute(p.id).at, label: p.name })) ?? []),
  ];
  const changeScope = (id: string) => {
    const next = projectTaskPlace(id);
    if (!next) setShowIssues(id === "all");
    setProject(next?.optionID);
  };
  const editingWorkflow = workflow && writable && resolved;
  return (
    <div className="tasks-screen" data-testid="tasks-screen" data-tab={tab}>
      {/* Task list, Issues und Requests füllt die Leiste (shell/areaPlaces.tsx); hier nur die Projekte des Trackers */}
      <AreaSidebar label="Tasks">
        {/* Ansichten (Liste, Board, Gantt …) stehen als Reiter über dem Tracker, nicht noch einmal hier (13.12.2026). */}
        {tab === "tasks" && nav?.projects.length ? (
          <AreaSection label="Projects">
            {nav.projects.map((p) => (
              <BasedNavRow key={p.id} label={p.name} icon={<Icon name={ownerOf(p.id) ? "folder" : "board"} size={16} />} count={p.open} current={known === p.id}
                onClick={() => setProject(known === p.id ? undefined : p.id)} testID={"tasks-project-" + p.id} />
            ))}
          </AreaSection>
        ) : null}
      </AreaSidebar>
      <article className="page page-database">
        {!sideShown && (ai || showPicker) && <div className="tasks-places">
          {ai && <BasedSwitcher label="Show" value={tab} onChange={pick} items={tabs} />}
          {showPicker && <BasedPicker label="Project" brief testID="tasks-scope" options={scopeOptions}
            value={known ? projectTaskRoute(known).at : hasBacklog && showIssues ? "all" : "personal"} onChange={changeScope} />}
        </div>}
        <div className="page-grid">
          <AreaActions count={tab === "tasks" && resolved && (known || shownCount) ? <p className="t-meta area-count" data-head-count="" data-testid="tasks-count">{[chosen?.name, shownCount].filter(Boolean).join(" · ")}</p>
              : tab === "issues" ? <p className="t-meta area-count" data-testid="issues-count">{openIssues(state.agents?.tasks ?? [])} open</p>
              : tab === "requests" ? <p className="t-meta area-count">Requests</p> : null}
            // Wie in jedem Bereich steht „Neu“ im Kopf (14.12.2026); legt an wie ⌘N → New task. Die Taste N gehört der Tabelle (TaskTracker).
            main={tab === "tasks" && resolved && writable ? { label: "New task", onClick: () => { holdTyping(); requestCreate("task"); } } : undefined}
            more={tab === "tasks" && resolved ? [
              ...(hasBacklog && !known ? [{ label: showIssues ? "Show personal tasks" : "Include all GitHub issues", description: "Personal tasks include assigned issues and those you add from Issues", onSelect: () => setShowIssues(!showIssues) }] : []),
              ...(chosenProject ? [{ label: "Open project", description: `Goal, roadmap and agents of ${chosenProject.name}`, onSelect: () => onOpenProject?.(chosenProject.id) }] : []),
              ...(ai && writable ? [{ label: "Workflow", description: "How tasks move between you and agents (W)", onSelect: () => setWorkflow(true) }] : []),
            ] : undefined} />
          {editingWorkflow ? <WorkflowDialog client={client} snap={state.agents} onClose={() => setWorkflow(false)} /> : null}
          {missing && <div className="tasks-trashed">
            <p className="t-desc" role="status">This project is no longer in the task list.</p>
            <BasedButton label="Show task list" onClick={() => setProject(undefined)} />
          </div>}
          <ActivePane.Provider value={paneActive && !editingWorkflow && resolved}><div className="form-behind" hidden={editingWorkflow || missing}>
          {tab === "tasks"
            ? <TaskTracker showIssues={showIssues} creating={creating} onCreated={() => setCreating(false)} client={client} state={state} onCount={setCount} onNav={setNav} scope={scope} native={native} />
            : tab === "issues" && state.agents
            ? <IssuesBoard client={client} snap={state.agents} writable={writable} />
            : <div className="tasks-requests"><Requests target={request} client={client} state={state} onReview={onReview} /></div>}
          </div></ActivePane.Provider>
        </div>
      </article>
    </div>
  );
}

const STATE_LABEL: Record<TaskState, string> = {
  received: "Received", understanding: "Understanding", question: "Needs you", proposal: "Proposal", executing: "Running", delegated: "Delegated",
  done: "Done", failed: "Failed", filed: "Filed as note", undone: "Undone",
};

const DOT: Record<TaskState, "success" | "warning" | "error" | "accent" | "neutral"> = {
  received: "neutral", understanding: "accent", question: "warning", proposal: "warning", executing: "accent", delegated: "neutral", done: "success", failed: "error", filed: "neutral", undone: "neutral",
};

const DECISION_LABEL: Record<Decision, string> = { auto: "", propose: "needs OK", ask: "", deny: "blocked" };

function Requests({ target, client, state, onReview }: { target: string | undefined; onReview: (id: string) => void; client: StoreClient; state: ShellState }) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const writable = state.status.state !== "readonly";
  const snap = state.agents;

  const loadError = useSnapshot(client, "agents", state.ready && !snap);
  // Wie ein Agent oder eine Routine aus einem Link (TeamScreen): sichtbar, im Fokus, markiert. Einmal je Ziel, damit
  // ein neuer Stand die Liste nicht zurückrollt.
  const list = useRef<HTMLDivElement>(null);
  const found = !!target && !!snap?.tasks.some((t) => t.id === target);
  useEffect(() => {
    if (!found) return;
    const frame = requestAnimationFrame(() => {
      const card = list.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(target!)}"]`);
      card?.scrollIntoView({ block: "center" });
      card?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [found, target]);

  // Je Karte: oben sähe man die Antwort weiter unten in der Liste nicht.
  const [problems, setProblems] = useState<Record<string, string>>({});
  // Bis zur Antwort nimmt eine Karte keine zweite Entscheidung an (Astra, E2-025).
  const pending = useRef(new Set<string>());
  const [answering, setAnswering] = useState<ReadonlySet<string>>(new Set());
  const act = (id: string, f: () => Promise<void>) => () => {
    if (pending.current.has(id)) return;
    const mark = (on: boolean) => { if (on) pending.current.add(id); else pending.current.delete(id); setAnswering(new Set(pending.current)); };
    mark(true);
    setProblems(({ [id]: _, ...rest }) => rest);
    f().catch((e: unknown) => setProblems((all) => ({ ...all, [id]: e instanceof Error ? e.message : String(e) }))).finally(() => mark(false));
  };
  const projects = useMemo(() => new Map(snap?.projects.map((p) => [p.id, p.name])), [snap?.projects]);
  const projectName = (id: string) => projects.get(id);
  const runsByTask = useMemo(() => {
    const groups = new Map<string, Rec<RunData>[]>();
    for (const run of snap?.runs ?? []) {
      const id = run.data.taskID;
      if (!id || run.data.kind === "main") continue;
      const group = groups.get(id);
      if (group) group.push(run);
      else groups.set(id, [run]);
    }
    return groups;
  }, [snap?.runs]);
  // Wie auf Home: Eine Anfrage steht da, sobald der Workspace sie kennt.
  const waiting = openApprovals(snap, ui.approvals);
  /** Was der Hauptagent selbst gekostet hat: aus seinem Lauf, sonst aus dem Verbrauch des Auftrags (Astra, E2-024). */
  const mainCost = (t: TaskView) => (t.data.runID ? snap?.runs.find((r) => r.id === t.data.runID && r.data.kind === "main")?.data.costEUR : undefined) ?? usdToEUR(t.data.usage?.costUSD ?? 0, snap?.main);
  const level = snap ? budgetLevel(snap.spentEUR, snap.main.monthlyBudgetEUR) : "ok";

  // Issues, mit denen noch niemand etwas angefangen hat, stehen unter „GitHub issues“, nicht zwischen den Aufträgen.
  const requests = (snap?.tasks ?? []).filter((t) => t.id === target || !untouchedIssue(t.data));
  return (
        <VStack gap={5}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              What you asked for on Home and in projects, with its steps and costs.
            </Text>
            {snap ? (
              <Text type="code" color="secondary" data-testid="tasks-budget">
                {`this month ${formatEUR(snap.spentEUR)}${snap.main.monthlyBudgetEUR !== undefined ? ` of ${formatEUR(snap.main.monthlyBudgetEUR)}` : ""}${level !== "ok" ? ` · budget ${level === "warning" ? "at 80 %" : "used up"}` : ""}`}
              </Text>
            ) : null}
          </VStack>

          {waiting.length > 0 ? (
            <VStack gap={3}>
              {waiting.map((a) => {
                const run = snap?.runs.find((r) => r.id === a.runID), who = askingAgent(run, snap);
                return <Card key={JSON.stringify([a.runID, a.callID, a.expected])} data-testid="run-approval">
                  <VStack gap={2}>
                    <HStack gap={2} vAlign="center"><StatusDot variant="warning" label="Needs you" /><Text type="label">Needs you</Text></HStack>
                    {run?.data.kind === "request"
                      // Ohne Betreff sähe eine Anfrage aus wie die andere (Astra F163).
                      ? <><Text type="body" display="block">{run.data.title || approvalSentence(who, a.name, a.input, askedPage(a.input))}</Text><Text type="supporting" color="secondary">{`Asked by ${who}`}</Text>
                        <BasedButton label="Review in Inbox" onClick={() => onReview(a.runID)} /></>
                      : !writable ? <ApprovalDetails input={a.input} />
                      : <ApprovalRequest tool={a.name} input={a.input} always={false} text={approvalSentence(who, a.name, a.input, askedPage(a.input))}
                      onAnswer={(c) => settleApproval(client, rt.agents, { runID: a.runID, callID: a.callID, tool: a.name, args: a.input, expected: a.expected }, c === "deny" ? "deny" : "allow")} />}
                  </VStack>
                </Card>;
              })}
            </VStack>
          ) : null}

          {!snap ? loadError ?? <Skeleton height={80} /> : requests.length === 0 ? (
            <EmptyState title="No requests yet" description="What you ask for on Home appears here, with its steps and costs." isCompact />
          ) : (
            <VStack ref={list} gap={3} as="ul" className="task-list" aria-label="Tasks">
              {requests.map((t) => (
                <TaskCard key={t.id} writable={writable} task={t} target={t.id === target} runs={runsByTask.get(t.id) ?? []} mainCost={mainCost(t)} busy={answering.has(t.id)} problem={problems[t.id]} projectName={projectName}
                  onAnswer={(o) => act(t.id, () => rt.runner.answer(t.id, o))()} onConfirm={act(t.id, () => rt.runner.confirm(t.id))} onDismiss={act(t.id, () => rt.runner.dismiss(t.id))}
                  onUndo={act(t.id, () => rt.runner.undo(t.id))} onRetry={act(t.id, () => rt.runner.retry(t.id))} onOpen={(id) => { location.hash = "page-" + id; }} />
              ))}
            </VStack>
          )}
        </VStack>
  );
}

interface CardProps {
  writable: boolean;
  task: TaskView;
  target: boolean;
  problem: string | undefined;
  runs: Rec<RunData>[];
  mainCost: number;
  busy: boolean;
  projectName: (id: string) => string | undefined;
  onAnswer: (option: string) => void;
  onConfirm: () => void;
  onDismiss: () => void;
  onUndo: () => void;
  onRetry: () => void;
  onOpen: (pageID: string) => void;
}

function TaskCard({ writable, task, target, problem, runs, mainCost, busy, projectName, onAnswer, onConfirm, onDismiss, onUndo, onRetry, onOpen }: CardProps) {
  const d = task.data;
  const blocked = taskRetryBlock(d);
  const working = d.state === "understanding" || d.state === "executing" || runs.some((r) => r.data.status === "running" && r.data.kind !== "main");
  const plan = d.plan?.actions.filter((a) => a.type !== "ask" && a.type !== "answer") ?? [];
  const cost = runs.reduce((n, r) => n + r.data.costEUR, mainCost);
  const firstPage = d.targets && d.plan?.actions.find((a) => a.type === "create_page") ? d.targets[d.plan.actions.find((a) => a.type === "create_page")!.id] : undefined;
  const madeTask = d.plan?.actions.find((a) => a.type === "create_task" && d.applied?.includes(a.id));
  const firstTask = madeTask ? d.targets?.[madeTask.id] : undefined;
  return (
    <li className="task-card" data-state={d.state} data-working={working ? "" : undefined} data-testid="task-card" data-item={task.id} data-target={target ? "" : undefined} tabIndex={target ? -1 : undefined}>
      <Card>
        <VStack gap={3}>
          <HStack gap={2} vAlign="center" hAlign="between" wrap="wrap">
            <HStack gap={2} vAlign="center" wrap="wrap">
              <StatusDot variant={DOT[d.state]} label={STATE_LABEL[d.state]} isPulsing={working} />
              <Text type="label" data-testid="task-state">{STATE_LABEL[d.state]}</Text>
              {d.waiting ? <Text type="supporting" color="secondary">{`· waiting: ${d.waiting}`}</Text> : null}
            </HStack>
            <Text type="supporting" color="secondary">{dateAndTime(toMs(d.createdAt))}</Text>
          </HStack>
          <Text type="body" display="block" className="task-input"><MentionText text={d.input} /></Text>

          {d.state === "understanding" ? (
            <VStack gap={1} aria-label="Understanding"><Skeleton height={10} width="70%" /><Skeleton height={10} width="45%" index={1} /></VStack>
          ) : null}

          {plan.length > 0 && d.state !== "undone" ? (
            <VStack gap={1} as="ul" className="task-plan" aria-label="Plan">
              {plan.map((a) => {
                const dec = d.decisions?.[a.id];
                const done = d.applied?.includes(a.id);
                return (
                  <li key={a.id}>
                    <HStack gap={2} vAlign="center">
                      <Text type="body">{(done ? "✓ " : "") + actionLabel(a, projectName)}</Text>
                      {dec && DECISION_LABEL[dec] && !done ? <Badge variant={dec === "deny" ? "error" : "warning"} label={DECISION_LABEL[dec]} /> : null}
                    </HStack>
                    {a.type === "plan_graph" && (d.state === "proposal" || d.state === "question") ? <PlanGraphSteps waves={graphWaves(a)} /> : null}
                  </li>
                );
              })}
            </VStack>
          ) : null}

          {runs.map((r) => (
            <HStack key={r.id} gap={2} vAlign="center" wrap="wrap" data-testid="task-run">
              <StatusDot variant={r.data.status === "done" ? "success" : r.data.status === "failed" ? "error" : r.data.status === "needsYou" ? "warning" : "accent"} label={r.data.status} isPulsing={r.data.status === "running"} />
              <Text type="body">{r.name}</Text>
              <Text type="code" color="secondary">{`${r.data.status} · ${formatEUR(r.data.costEUR)}${r.data.budgetEUR !== undefined ? ` of ${formatEUR(r.data.budgetEUR)}` : ""}`}</Text>
              {r.data.result && r.data.status !== "running" ? <Text type="supporting" color="secondary" maxLines={1}>{resultLine(r.data.result)}</Text> : null}
            </HStack>
          ))}

          {d.state === "delegated" && d.result ? <AgentText text={d.result} className="t-desc" /> : null}
          {d.state === "question" && d.question ? (
            <VStack gap={2} className="task-ask">
              <AgentQuestion text={d.question.text} />
              {writable && <HStack gap={2} wrap="wrap">
                {d.question.options.map((o) => <Button key={o} variant="secondary" label={o} isDisabled={busy} onClick={() => onAnswer(o)} />)}
              </HStack>}
            </VStack>
          ) : null}

          {d.state === "proposal" ? (
            <VStack gap={2} className="task-ask">
              {(d.proposal ?? []).map((r) => <Text key={r} type="supporting" color="secondary">{r}</Text>)}
              {writable && <HStack gap={2} wrap="wrap">
                {plan.some((a) => d.decisions?.[a.id] !== "deny") ? <BasedButton variant={isTrashPlan(d.plan) ? "danger" : "primary"} label={isTrashPlan(d.plan) ? "Delete project" : "Go ahead"} disabled={busy} onClick={onConfirm} /> : null}
                <Button variant="secondary" label={isTrashPlan(d.plan) ? "Keep project" : "File as note"} isDisabled={busy} onClick={onDismiss} />
              </HStack>}
            </VStack>
          ) : null}

          {d.answer && d.state === "done" ? <AgentText text={d.answer} className="task-answer" testID="task-answer" /> : null}

          {(d.state === "done" || d.state === "undone" || d.state === "filed") && d.result && !(d.state === "done" && d.answer && d.result === "Answered") ? <Text type="supporting" color="secondary" data-testid="task-result">{d.result}</Text> : null}
          {d.state === "failed" ? <Text type="supporting" className="task-error">{d.error ?? "Something went wrong."}</Text> : null}

          {d.state === "done" || d.state === "failed" || d.state === "filed" ? (
            <HStack gap={2} wrap="wrap" vAlign="center">
              {writable && d.state === "done" && (d.undo?.length ?? 0) > 0 ? <Button variant="secondary" label="Undo" isDisabled={busy} onClick={onUndo} /> : null}
              {d.state === "done" && firstPage ? <Button variant="ghost" label="Open page" onClick={() => onOpen(firstPage)} /> : null}
              {d.state === "done" && firstTask ? <Button variant="ghost" label="Open task" onClick={() => onOpen(firstTask)} /> : null}
              {d.state === "filed" && d.noteID ? <Button variant="ghost" label="Open Inbox" onClick={() => onOpen(INBOX_PAGE_ID)} /> : null}
              {d.state === "done" ? null : blocked ? <Text type="supporting" color="secondary" data-testid="task-retry-block">{blocked}</Text> : writable && <Button variant="secondary" label="Try again" isDisabled={busy} onClick={onRetry} />}
              {cost > 0 ? <Text type="code" color="secondary">{formatEUR(cost)}</Text> : null}
            </HStack>
          ) : null}
          {problem ? <Text type="supporting" className="task-error" role="alert">{problem}</Text> : null}
        </VStack>
      </Card>
    </li>
  );
}

