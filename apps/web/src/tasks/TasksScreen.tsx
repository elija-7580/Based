// Bereich „Tasks“ (Elija 11.12.2026, Stand wie Macro): oben der Aufgaben-Tracker des Workspaces (./TaskTracker.tsx –
// Status, Priorität, Projekte, Zuständige inklusive Agenten; Liste, Board, Gantt, Kalender), daneben „Requests“:
// BSD-195/196/160: schlichte Auftragsliste zum Testen des Agenten-Kerns – Eingabe wird sofort eine Karte
// („Received“), dann Plan, Rückfrage-Knöpfe, Vorschlag bestätigen, Undo, Try again; Unteragenten mit Kosten und
// Freigaben. Die eigentliche Startseite (Zeitbogen, fliegende Karten; BSD-162/197) baut darauf auf.
import { settleApproval } from "../home/settleApproval.js";
import { composerDraft } from "../shell/composerDraft.js";
import { ModelState, type ModelSetup } from "../components/ModelState.js";
import { askedPage } from "../home/ApprovalDetails.js";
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
import { useComposeMention } from "../components/useComposeMention.js";
import { AgentQuestion, AgentText } from "../components/AgentText.js";
import { MentionText } from "../components/MentionText.js";
import { actionLabel, budgetLevel, usdToEUR, resultLine, graphWaves, formatEUR, INBOX_PAGE_ID, isTrashPlan, type Decision, type domain, type Rec, type RunData, type TaskState, type TaskView } from "@based/brain";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { BasedButton, BasedTextArea, BasedNavRow, BasedSwitcher } from "@based/ui/astryx";
import { WorkflowDialog } from "./WorkflowDialog.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import { Icon } from "../icons.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useAreaView } from "../shell/areaView.js";
import { AreaSection, AreaSidebar, useAreaSidebarShown } from "../shell/areaSidebar.js";
import { needsUser, taskRetryBlock } from "@based/brain";
import type { NativeListFrame } from "../mobile/NativeList.js";
import { approvalSentence } from "@based/brain/home";
import { tasksRuntime } from "./runtime.js";
import { IssuesBoard } from "./IssuesBoard.js";
import { isIssue, openIssues } from "./issues.js";
import { projectScope, TaskTracker, type TrackerNav } from "./TaskTracker.js";
import { useTasksProjectIntent, type TasksProjectIntent } from "./projectIntent.js";
import "./tasks.css";
import { PlanGraphSteps } from "./PlanGraphSteps.js";
import { aiSetting } from "../shell/ai.js";
import { requestCreate, useCreateIntent } from "../shell/createIntent.js";
import { holdTyping } from "../shell/holdTyping.js";

type Tab = "tasks" | "issues" | "requests";
const asTab = (id: string | undefined): Tab => (id === "requests" || id === "issues" ? id : "tasks");
const PROJECT = "project/";

export function TasksScreen({ request, client, state, onReview, onSetup, onOpenProject }: {
  /** Dieser Auftrag aus der Adresse (#tasks/<id>): „Requests“ geht auf, seine Karte ist markiert. */
  request?: string | undefined;
  onSetup: ModelSetup; onReview: (id: string) => void; client: StoreClient; state: ShellState;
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
  const tab: Tab = !ai || (picked === "issues" && !hasIssues) ? "tasks" : picked;
  const [count, setCount] = useState<string>();
  const [nav, setNav] = useState<TrackerNav>();
  const [workflow, setWorkflow] = useState(false);
  // W öffnet den Workflow (wer bei welchem Status an der Aufgabe arbeitet)
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive || !ai) return;
    if (tab !== "tasks") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.key !== "w" || ownsPlainKeys(e.target)) return;
      if ((e.target as HTMLElement | null)?.closest?.("[role=dialog], [data-testid=row-peek]")) return;
      e.preventDefault();
      setWorkflow(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, paneActive, ai]);
  // Projekt aus der Leiste: filtert alle Ansichten (wie ein Projekt bei Macro); nochmal klicken hebt auf.
  const project = place.at?.startsWith(PROJECT) ? place.at.slice(PROJECT.length) : undefined;
  const setProject = (id: string | undefined, opts?: { settle?: boolean }) => place.go(id === undefined ? undefined : PROJECT + id, opts);
  const known = nav?.projects.some((p) => p.id === project) ? project : undefined;
  // Mit gewähltem Projekt zählt der Kopf nur dessen offene Aufgaben.
  const chosen = nav?.projects.find((p) => p.id === known);
  const shownCount = chosen ? (chosen.open ? `${chosen.open} open` : undefined) : count;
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
  const [wantView, setWantView] = useState<TasksProjectIntent["view"]>();
  useTasksProjectIntent((intent) => {
    setProject(intent.optionID, { settle: true });
    setWantView(intent.view);
  });
  useEffect(() => {
    if (!wantView || !nav) return;
    const v = nav.views.find((x) => x.type === wantView);
    if (v) nav.show(v.id);
    setWantView(undefined);
  }, [wantView, nav]);
  const [creating, setCreating] = useState(false);
  useCreateIntent("task", () => {
    if (state.status.state === "readonly") return;
    if (tab !== "tasks") pick("tasks");
    setCreating(true);
  }, paneActive);
  const tabs = [{ id: "tasks", label: "Tasks" }, ...(hasIssues ? [{ id: "issues", label: "Issues" }] : []), { id: "requests", label: waiting ? `Requests · ${waiting}` : "Requests" }];
  const native: NativeListFrame = {
    page: "tasks", title: "Tasks", detail: [chosen?.name, shownCount].filter(Boolean).join(" · "), ...(ai ? { tabs, tab, onTab: pick } : {}),
    scopes: [{ id: "", label: "All projects" }, ...(nav?.projects.map((p) => ({ id: p.id, label: p.open ? `${p.name} · ${p.open}` : p.name })) ?? [])], scope: known ?? "", onScope: (id) => setProject(id || undefined),
  };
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
        <div className="page-grid">
          <AreaActions count={tab === "tasks" && (known || shownCount) ? <p className="t-meta area-count" data-head-count="" data-testid="tasks-count">{[chosen?.name, shownCount].filter(Boolean).join(" · ")}</p>
              : tab === "issues" ? <p className="t-meta area-count" data-testid="issues-count">{openIssues(state.agents?.tasks ?? [])} open</p>
              : tab === "requests" ? <p className="t-meta area-count">Requests</p> : null}
            // Wie in jedem Bereich steht „Neu“ im Kopf (14.12.2026); legt an wie ⌘N → New task. Die Taste N gehört der Tabelle (TaskTracker).
            main={tab === "tasks" && state.status.state !== "readonly" ? { label: "New task", onClick: () => { holdTyping(); requestCreate("task"); } } : undefined}
            more={tab === "tasks" ? [
              ...(chosenProject ? [{ label: "Open project", description: `Goal, roadmap and agents of ${chosenProject.name}`, onSelect: () => onOpenProject?.(chosenProject.id) }] : []),
              ...(ai ? [{ label: "Workflow", description: "How tasks move between you and agents (W)", onSelect: () => setWorkflow(true) }] : []),
            ] : undefined}>
              {sideShown || !ai ? null : <BasedSwitcher label="Show" value={tab} onChange={pick} items={tabs} />}
          </AreaActions>
          {workflow ? <WorkflowDialog client={client} snap={state.agents} onClose={() => setWorkflow(false)} /> : null}
          <ActivePane.Provider value={paneActive && !workflow}><div className="form-behind" hidden={workflow}>
          {tab === "tasks"
            ? <TaskTracker creating={creating} onCreated={() => setCreating(false)} client={client} state={state} onCount={setCount} onNav={setNav} scope={scope} native={native} />
            : tab === "issues" && state.agents
            ? <IssuesBoard client={client} snap={state.agents} writable={state.status.state !== "readonly"} />
            : <div className="tasks-requests"><Requests target={request} onSetup={onSetup} client={client} state={state} onReview={onReview} /></div>}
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

function Requests({ target, client, state, onReview, onSetup }: { target: string | undefined; onSetup: ModelSetup; onReview: (id: string) => void; client: StoreClient; state: ShellState }) {
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const draft = composerDraft("requests");
  const [text, setText] = useState(draft.read);
  const write = (value: string) => { draft.write(value); setText(value); };
  const mention = useComposeMention(client, write);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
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

  const send = async () => {
    const t = text.trim();
    if (!t || busy || !state.ready) return;
    setBusy(true);
    setError(undefined);
    const at = draft.revision();
    try {
      await rt.submit(t);
      const same = at === draft.revision();
      draft.acknowledge(text, at);
      if (same) setText(value => value === text ? "" : value);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Je Karte: oben am Eingabefeld sähe man die Antwort weiter unten in der Liste nicht.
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

  return (
        <VStack gap={5}>
          <VStack gap={1}>
            <Text type="supporting" color="secondary">
              Everything you send becomes a card. It stays here until Based knows where it belongs.
            </Text>
            {snap ? (
              <Text type="code" color="secondary" data-testid="tasks-budget">
                {`this month ${formatEUR(snap.spentEUR)}${snap.main.monthlyBudgetEUR !== undefined ? ` of ${formatEUR(snap.main.monthlyBudgetEUR)}` : ""}${level !== "ok" ? ` · budget ${level === "warning" ? "at 80 %" : "used up"}` : ""}`}
              </Text>
            ) : null}
          </VStack>

          <Card>
            {mention.dialog}
            <form onInput={mention.onInput} onKeyDown={e => {
              if (e.target instanceof HTMLTextAreaElement && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); }
            }} onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <VStack gap={3}>
                <BasedTextArea label="Tell the main agent" value={text} onChange={write} rows={2} placeholder="Buy milk tomorrow · Research competitors for Publit · Remind me daily at 7:30 …" />
                <HStack gap={3} vAlign="center" hAlign="between" wrap="wrap">
                  {ui.ready ? <Text type="supporting" color="secondary">Saved first, then planned — also offline.</Text> :
                    busy ? null : <ModelState context="request" ready={ui.ready} onSetup={onSetup} />}
                  <Button type="submit" variant="primary" label="Send" isDisabled={!text.trim() || busy || !state.ready} />
                </HStack>
                {error ? <Text type="supporting" className="task-error" role="alert">{error}</Text> : null}
              </VStack>
            </form>
          </Card>

          {waiting.length > 0 ? (
            <VStack gap={3}>
              {waiting.map((a) => {
                const run = snap?.runs.find((r) => r.id === a.runID), who = askingAgent(run, snap);
                return <Card key={a.runID + a.callID} data-testid="run-approval">
                  <VStack gap={2}>
                    <HStack gap={2} vAlign="center"><StatusDot variant="warning" label="Needs you" /><Text type="label">Needs you</Text></HStack>
                    {run?.data.kind === "request"
                      // Ohne Betreff sähe eine Anfrage aus wie die andere (Astra F163).
                      ? <><Text type="body" display="block">{run.data.title || approvalSentence(who, a.name, a.input, askedPage(a.input))}</Text><Text type="supporting" color="secondary">{`Asked by ${who}`}</Text>
                        <BasedButton label="Review in Inbox" onClick={() => onReview(a.runID)} /></>
                      : <ApprovalRequest tool={a.name} input={a.input} always={false} text={approvalSentence(who, a.name, a.input, askedPage(a.input))}
                      onAnswer={(c) => settleApproval(client, rt.agents, { runID: a.runID, callID: a.callID, tool: a.name }, c === "deny" ? "deny" : "allow")} />}
                  </VStack>
                </Card>;
              })}
            </VStack>
          ) : null}

          {!snap ? loadError ?? <Skeleton height={80} /> : snap.tasks.length === 0 ? (
            <EmptyState title="No tasks yet" description="Write what's on your mind. Based files it as a task, page, project update, reminder or agent." isCompact />
          ) : (
            <VStack ref={list} gap={3} as="ul" className="task-list" aria-label="Tasks">
              {snap.tasks.map((t) => (
                <TaskCard key={t.id} task={t} target={t.id === target} runs={runsByTask.get(t.id) ?? []} mainCost={mainCost(t)} busy={answering.has(t.id)} problem={problems[t.id]} projectName={projectName}
                  onAnswer={(o) => act(t.id, () => rt.runner.answer(t.id, o))()} onConfirm={act(t.id, () => rt.runner.confirm(t.id))} onDismiss={act(t.id, () => rt.runner.dismiss(t.id))}
                  onUndo={act(t.id, () => rt.runner.undo(t.id))} onRetry={act(t.id, () => rt.runner.retry(t.id))} onOpen={(id) => { location.hash = "page-" + id; }} />
              ))}
            </VStack>
          )}
        </VStack>
  );
}

function clock(swift: number): string {
  const d = new Date(swift * 1000 + 978_307_200_000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

interface CardProps {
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

function TaskCard({ task, target, problem, runs, mainCost, busy, projectName, onAnswer, onConfirm, onDismiss, onUndo, onRetry, onOpen }: CardProps) {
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
          <HStack gap={2} vAlign="center" hAlign="between">
            <HStack gap={2} vAlign="center">
              <StatusDot variant={DOT[d.state]} label={STATE_LABEL[d.state]} isPulsing={working} />
              <Text type="label" data-testid="task-state">{STATE_LABEL[d.state]}</Text>
              {d.waiting ? <Text type="supporting" color="secondary">{`· waiting: ${d.waiting}`}</Text> : null}
            </HStack>
            <Text type="code" color="secondary">{clock(d.createdAt)}</Text>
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
            <HStack key={r.id} gap={2} vAlign="center" data-testid="task-run">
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
              <HStack gap={2} wrap="wrap">
                {d.question.options.map((o) => <Button key={o} variant="secondary" label={o} isDisabled={busy} onClick={() => onAnswer(o)} />)}
              </HStack>
            </VStack>
          ) : null}

          {d.state === "proposal" ? (
            <VStack gap={2} className="task-ask">
              {(d.proposal ?? []).map((r) => <Text key={r} type="supporting" color="secondary">{r}</Text>)}
              <HStack gap={2} wrap="wrap">
                {plan.some((a) => d.decisions?.[a.id] !== "deny") ? <BasedButton variant={isTrashPlan(d.plan) ? "danger" : "primary"} label={isTrashPlan(d.plan) ? "Delete project" : "Go ahead"} disabled={busy} onClick={onConfirm} /> : null}
                <Button variant="secondary" label={isTrashPlan(d.plan) ? "Keep project" : "File as note"} isDisabled={busy} onClick={onDismiss} />
              </HStack>
            </VStack>
          ) : null}

          {d.answer && d.state === "done" ? <AgentText text={d.answer} className="task-answer" testID="task-answer" /> : null}

          {(d.state === "done" || d.state === "undone" || d.state === "filed") && d.result && !(d.state === "done" && d.answer && d.result === "Answered") ? <Text type="supporting" color="secondary" data-testid="task-result">{d.result}</Text> : null}
          {d.state === "failed" ? <Text type="supporting" className="task-error">{d.error ?? "Something went wrong."}</Text> : null}

          {d.state === "done" || d.state === "failed" || d.state === "filed" ? (
            <HStack gap={2} wrap="wrap" vAlign="center">
              {d.state === "done" && (d.undo?.length ?? 0) > 0 ? <Button variant="secondary" label="Undo" isDisabled={busy} onClick={onUndo} /> : null}
              {d.state === "done" && firstPage ? <Button variant="ghost" label="Open page" onClick={() => onOpen(firstPage)} /> : null}
              {d.state === "done" && firstTask ? <Button variant="ghost" label="Open task" onClick={() => onOpen(firstTask)} /> : null}
              {d.state === "filed" && d.noteID ? <Button variant="ghost" label="Open Inbox" onClick={() => onOpen(INBOX_PAGE_ID)} /> : null}
              {d.state === "done" ? null : blocked ? <Text type="supporting" color="secondary" data-testid="task-retry-block">{blocked}</Text> : <Button variant="secondary" label="Try again" isDisabled={busy} onClick={onRetry} />}
              {cost > 0 ? <Text type="code" color="secondary">{formatEUR(cost)}</Text> : null}
            </HStack>
          ) : null}
          {problem ? <Text type="supporting" className="task-error" role="alert">{problem}</Text> : null}
        </VStack>
      </Card>
    </li>
  );
}

