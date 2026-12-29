// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Agents als Arbeitsfläche in drei Spalten (Elija 21.12.2026, Entwurf B: „viel zu wenig struktur“, Agenten und
// Aufgaben nicht in einer Liste). Links wählt man den Agenten, in der Mitte stehen seine Aufgaben in Gruppen, rechts
// die Vorschau: Freigabe, Schritte, Ergebnis und die Knöpfe dazu mit ihrer Taste. Das Eingabefeld ist zu und öffnet
// sich in der Vorschau. Schmal liegt die Vorschau über den Aufgaben. Gerechnet wird in ./agentWork.ts und ./model.ts.
import { useFollowUp } from "./followUp.js";
import { composerDraft } from "../shell/composerDraft.js";
import { EmptyDesk } from "../screens/Desk.js";
import { circleOf, StatusCircle } from "@based/ui";
import { ACTION_KEYS } from "../shell/actionKeys.js";
import { isRunFinished, toMs, type AgentSnapshot, type Assignee, type Rec, type RunData } from "@based/brain";
import { RunWrittenPages, useRunWritten } from "../home/RunWritten.js";
import { agentDetail, approvalText, runLanes } from "@based/brain/home";
import { askedPage } from "../home/ApprovalDetails.js";
import { BasedMenu, BasedButton, BasedChoiceRow, BasedEmpty, BasedGroupHead, BasedIconButton, BasedListRow, BasedNavRow, BasedTextArea } from "@based/ui/astryx";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ModelState } from "../components/ModelState.js";
import { WrittenPages } from "../home/WrittenPages.js";
import { RunWait } from "../home/RunWait.js";
import { RunApproval } from "../home/RunApproval.js";
import { AgentText, TaskText } from "../components/AgentText.js";
import { clock, useRunEvents } from "../home/hooks.js";
import { Icon } from "../icons.js";
import { useIsPhone } from "../phone/usePhoneLayout.js";
import { shownIn, useBackStep } from "../shell/backSteps.js";
import type { Route } from "../shell/router.js";
import { ModelName } from "../connections/ConnectionIcon.js";
import type { TasksRuntime, TasksUiState } from "../tasks/runtime.js";
import type { StoreClient } from "../worker/client.js";
import { AgentRequest } from "./AgentRequest.js";
import { agentWork, since, type WorkGroupID, type WorkItem, type WorkTone } from "./agentWork.js";
import { canRetry, canStop } from "./board.js";
import { elapsed, PRESENCE_LABEL, workingCount, type AgentRow } from "./model.js";
import { reviewRun } from "./runReview.js";
import { Spark } from "./Spark.js";
import { TaskAssignment } from "./TaskAssignment.js";

interface Props {
  client: StoreClient;
  snap: AgentSnapshot;
  now: number;
  agents: AgentRow[];
  rt: Pick<TasksRuntime, "runner" | "agents" | "stopRun">;
  ui: TasksUiState;
  readOnly: boolean;
  /** Agent aus einem Link (#team-agents/<id>): wird gewählt und markiert. */
  target: string | undefined;
  selected: string | undefined;
  /** Wunsch, eine Aufgabe zu vergeben (N, A, ⌘K): öffnet das Formular in der Vorschau. */
  request: { to: Assignee | "auto" } | undefined;
  onAssign: (to: Assignee | "auto") => void;
  onNewAgent: () => void;
  /** Formular zu: der Wunsch ist erledigt und öffnet es beim nächsten Besuch nicht wieder. */
  onAssignDone: () => void;
  /** Die Tasten dieser Ansicht; gedrückt werden sie über useTeamKeys. */
  keys: RefObject<((e: KeyboardEvent) => boolean) | undefined>;
  /** Welcher Agent links gewählt ist, für „Assign task“ im Kopf der Fläche. */
  chosen: RefObject<string | undefined>;
  onNavigate: (r: Route) => void;
  onEdit: (id: string) => void;
  onMemory: (id: string) => void;
}

/** Das Formular „Assign a task“ stand offen, als man den Bereich verließ (nur dieser Tab). */
const assignmentOpen = composerDraft("assign-open", { tabOnly: true });

const TONE = { working: "active", needsYou: "danger", queued: "muted", idle: "muted" } as const;
/** `data-status` wie an den anderen Listen der Läufe. */
const STATUS = { danger: "needsYou", active: "running", queued: "queued", done: "done", failed: "failed", stopped: "cancelled" } as const;
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AgentsView(p: Props) {
  const phone = useIsPhone();
  const { client, snap, now, agents, ui, readOnly, target, request, onAssign, onAssignDone, onNavigate } = p;
  const agentID = p.selected;
  const [closed, setClosed] = useState<readonly WorkGroupID[]>([]);
  const [picked, setPicked] = useState<string>();
  /** Schmal: die Vorschau liegt über den Aufgaben, erst nach einer Wahl. */
  const [front, setFront] = useState(false);
  // Noch nichts vergeben: das Formular steht offen da, ohne den Fokus zu nehmen. Sonst öffnet es N, A oder ein Knopf.
  const [composing, setComposing] = useState(() => !!request || assignmentOpen.read() !== "" || !agentWork(snap, now).some((g) => g.total));
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);

  useEffect(() => { setFront(false); }, [agentID]);
  useEffect(() => { if (request) { setComposing(true); setFront(true); } }, [request]);

  // Ein entfernter Agent ist nicht mehr wählbar: dann wieder alle
  const agent = agents.find((a) => a.id === agentID);
  const groups = useMemo(() => agentWork(snap, now, agent?.id), [snap, now, agent?.id]);
  const items = useMemo(() => groups.flatMap((g) => (closed.includes(g.id) ? [] : g.items)), [groups, closed]);
  const all = groups.reduce((n, g) => n + g.total, 0);
  const item = items.find((x) => x.id === picked) ?? items[0];
  useEffect(() => { setAsking(false); }, [item?.id]);

  const closeForm = () => { if (composing) { setComposing(false); onAssignDone(); } };
  // Mitten im Schreiben woanders nachgesehen: zurück steht das Formular mit dem Text wieder offen.
  useEffect(() => { assignmentOpen.write(composing ? "1" : ""); }, [composing]);
  const choose = (id: string | undefined) => {
    setPicked(undefined); setFront(false);
    if (id !== agentID) onNavigate(id ? { name: "team", tab: "agents", item: id } : { name: "team" });
  };
  const pick = (x: WorkItem, show: boolean) => { setPicked(x.id); closeForm(); if (show) setFront(true); };
  const back = () => {
    closeForm();
    setFront(false);
    // Ohne Aufgaben gibt es keine Liste: dann hält die Fläche den Fokus, und die Tasten des Bereichs wirken weiter.
    (list.current ?? aside.current?.closest<HTMLElement>(".panel"))?.focus({ preventScroll: true });
  };
  // Schmal liegt die Vorschau über den Aufgaben; breit steht sie daneben und ist kein Schritt.
  useBackStep(front, back, () => shownIn(aside.current, ".agents-back"));
  const open = (x: WorkItem) => {
    if (x.kind === "request") onNavigate({ name: "notifications", request: x.runID! });
    else if (x.kind === "run") onNavigate({ name: "agent", id: x.runID! });
  };
  const assign = () => onAssign(agent ? { agentID: agent.id } : "auto");
  const watch = agent?.now ?? agent?.last;
  const approving = !composing && !!item?.runID && ui.approvals.some((a) => a.runID === item.runID) && item.kind === "run";

  // Verlässt man den Reiter, gehören die Tasten wieder den Zeilen und dem Runs-Board.
  const ownKeys = p.keys, chosen = p.chosen;
  chosen.current = agent?.id;
  useEffect(() => () => { ownKeys.current = undefined; chosen.current = undefined; }, [ownKeys, chosen]);
  p.keys.current = (e) => {
    const inside = (el: Element | null) => !!el && document.activeElement instanceof Element && el.contains(document.activeElement);
    const onButton = document.activeElement instanceof HTMLButtonElement || document.activeElement instanceof HTMLAnchorElement;
    const inList = document.activeElement === list.current;
    const press = (key: string) => {
      const b = aside.current?.querySelector<HTMLButtonElement>(`[data-key="${key}"] button:not(:disabled)`);
      if (!b || composing) return false;
      b.click();
      return true;
    };
    const down = e.key === "j" || (inList && e.key === "ArrowDown"), up = e.key === "k" || (inList && e.key === "ArrowUp");
    if ((down || up) && !e.shiftKey) {
      if (!items.length) return true;
      const i = item ? items.indexOf(item) : -1;
      // Der erste Druck macht die Auswahl sichtbar (Fokus in die Liste), dann wandert sie
      const next = inList || inside(aside.current) ? items[Math.max(0, Math.min(items.length - 1, i + (down ? 1 : -1)))]! : item!;
      list.current?.focus({ preventScroll: true });
      pick(next, false);
      requestAnimationFrame(() => list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }));
      return true;
    }
    // H/L: voriger oder nächster Agent (wie die Spalten auf dem Runs-Board), „All agents“ zuerst
    if ((e.key === "h" || e.key === "l") && !e.shiftKey) {
      const ids = [undefined, ...agents.map((a) => a.id)];
      choose(ids[Math.max(0, Math.min(ids.length - 1, ids.indexOf(agent?.id) + (e.key === "l" ? 1 : -1)))]);
      return true;
    }
    if (e.key === "Escape" && (front || composing)) { back(); return true; }
    if (e.key === "Enter" && !onButton && item && !composing) {
      // schmal steht die Vorschau noch nicht da: Enter zeigt erst sie, dann den Lauf
      if (!aside.current?.offsetParent) setFront(true); else open(item);
      return true;
    }
    if (e.key === "Backspace" && e.shiftKey) return press("stop");
    if (e.shiftKey) return false;
    if (e.key === "r") return press("retry");
    if (e.key === "f") return press("follow");
    // A gehört der offenen Freigabe, solange eine in der Vorschau steht
    if (e.key === "a" && !readOnly && !approving) { assign(); return true; }
    if (e.key === "w" && watch) { onNavigate(agent?.now ? { name: "agent", id: watch.runID, log: true } : { name: "agent", id: watch.runID }); return true; }
    return false;
  };

  const leadLabel = (a: AgentRow) => a.leads?.length ? "Leads " + a.leads[0]!.name + (a.leads.length > 1 ? " +" + (a.leads.length - 1) : "") : a.detail;
  const working = workingCount(agents);
  // Wartende Läufe, nicht Agenten: neben „1 needs you“ standen vier (25.12.2026).
  const waiting = useMemo(() => agentWork(snap, now).find((g) => g.id === "needsYou")?.total ?? 0, [snap, now]);
  return (
    <div className="agents-view" data-front={front || undefined}>
      <div className="agents-grid">
        <nav className="agents-col agents-who" aria-label="Choose an agent">
          <BasedChoiceRow as="div" title="All agents" selected={!agent} onSelect={() => choose(undefined)} tone={waiting ? "danger" : working ? "active" : "muted"}
            detail={waiting ? `${waiting} ${waiting === 1 ? "needs" : "need"} you` : working ? <span data-testid="team-working">{working} working</span> : "Nobody is working"} testID="team-all" />
          <ul className="agents-list" aria-label="Agents" data-testid="team-agents">
            {agents.map((a) => (
              <BasedChoiceRow key={a.id} title={a.name} selected={a.id === agent?.id} onSelect={() => choose(a.id)} tone={TONE[a.presence]} count={a.open}
                {...(target === a.id ? { tabIndex: -1 } : {})}
                data={{ presence: a.presence, item: a.id, object: `agent:${a.id}`, target: target === a.id ? "" : undefined }}
                detail={<span data-testid="team-agent-now" title={a.leads?.map(p => p.name).join(" · ") || a.now?.title || a.detail}>
                  {a.presence === "idle" ? leadLabel(a) : `${PRESENCE_LABEL[a.presence]}${a.presence === "working" && a.now ? ` · ${elapsed(now - a.now.startedAt)}` : ""}${a.now ? ` · ${a.now.title}` : ""}`}
                </span>} />
            ))}
          </ul>
          {readOnly ? null : <BasedNavRow label="New agent" icon={<Icon name="plus" size={16} />} onClick={p.onNewAgent} />}
        </nav>

        <section className="agents-col agents-tasks" aria-label="Agent tasks">
          <header className="agents-bar" data-testid="team-agent-bar">
            <div className="agents-bar-text">
              <h2 className="t-section">{agent?.name ?? "All agents"}</h2>
              <p className="t-desc" title={agent?.detail}>{agent ? <>{agent.detail}{agent.model ? <> · <ModelName model={agent.model} /></> : null}</> : `${all} ${all === 1 ? "task" : "tasks"}`}</p>
            </div>
            {agent ? <>
              <Spark a={agent} />
              <span className="agents-bar-actions">
                {agent.leads?.length ? <BasedMenu label={agent.leads.length === 1 ? "Project" : "Projects"} variant="ghost" items={[
                  ...agent.leads.map(project => ({ label: project.name, description: project.goal || "Project chat", onSelect: () => onNavigate({ name: "chat", projectID: project.id }) })),
                  ...Array.from(new Map(agent.leads.flatMap(p => p.squad ? [[p.squad.id, p.squad] as const] : [])).values())
                    .map(squad => ({ label: squad.name, description: "Squad", onSelect: () => onNavigate({ name: "team", tab: "squads", item: squad.id }) })),
                ]} /> : null}
                {agent.now ? <BasedButton key="watch" label="Watch" variant="ghost" keys="W" ariaLabel={`Open what ${agent.name} is working on`} onClick={() => onNavigate({ name: "agent", id: agent.now!.runID, log: true })} /> : null}
                {agent.last ? <BasedButton key="last" label="Last run" variant="ghost" {...(agent.now ? {} : { keys: "W" })} ariaLabel={`Last run of ${agent.name}`} onClick={() => onNavigate({ name: "agent", id: agent.last!.runID })} /> : null}
                <BasedIconButton label={`What ${agent.name} remembers`} tooltip="Memory" icon={<Icon name="bulb" size={16} />} onClick={() => p.onMemory(agent.id)} />
                {agent.main
                  ? <BasedIconButton label="Main agent settings" tooltip="Settings" icon={<Icon name="settings" size={16} />} onClick={() => onNavigate({ name: "settings", page: "agent-work" })} />
                  : readOnly ? null : <BasedIconButton label={`Edit ${agent.name}`} tooltip="Edit agent" icon={<Icon name="settings" size={16} />} onClick={() => p.onEdit(agent.id)} />}
                {readOnly ? null : <BasedButton label="Assign" {...(approving ? {} : { keys: ACTION_KEYS.assign })} ariaLabel={`Assign a task to ${agent.name}`} onClick={assign} />}
              </span>
            </> : null}
          </header>
          <div className="agents-note">{composing ? null : <ModelState context="team" ready={ui.ready} testID="team-no-model" onSetup={onNavigate} />}</div>
          {all === 0 ? (
            <BasedEmpty figure={<EmptyDesk area="agents" />} title={agent ? `${agent.name} has no tasks yet` : "No tasks yet"} description="Assign a task and follow its steps here."
              {...(readOnly ? {} : { action: { label: "Assign task", onClick: assign } })} />
          ) : <>
            <div className="agents-cols t-meta" aria-hidden="true"><span>Task</span>{agent ? null : <span className="agents-cols-agent">Agent</span>}<span>When</span></div>
            <div ref={list} className="agents-groups" role="group" aria-label="Tasks by status" tabIndex={0} data-list-keys="" data-arrow-nav="off" data-testid="team-work" data-one={agent ? "" : undefined}>
              {groups.map((g) => (
                <section key={g.id} aria-label={g.label} data-native-first={g.id === "needsYou" && g.total && !agent ? "" : undefined}>
                  <BasedGroupHead label={g.label} count={g.total} open={!closed.includes(g.id)} controls={`agents-${g.id}`} tone={g.id === "needsYou" && g.total ? "danger" : "muted"}
                    onToggle={() => setClosed((c) => (c.includes(g.id) ? c.filter((x) => x !== g.id) : [...c, g.id]))} />
                  {closed.includes(g.id) || !g.items.length ? null : (
                    <div role="listbox" aria-label={`${g.label} tasks`} id={`agents-${g.id}`} data-list-keys="">
                      {g.items.map((x) => (
                        <BasedListRow key={x.id} option selected={x.id === item?.id && !composing} title={x.title} ariaLabel={x.title}
                          data={{ status: STATUS[x.tone], object: x.kind === "run" ? `run:${x.runID}` : undefined }}
                          icon={<Mark tone={x.tone} />} {...(phone ? { lines: 2 as const, description: [agent ? "" : x.agent, x.note].filter(Boolean).join(" · ") || undefined } : { description: x.note || undefined, ...(agent ? {} : { owner: x.agent }) })} meta={since(now - x.at)}
                          onClick={() => pick(x, true)} onDoubleClick={() => open(x)} />
                      ))}
                    </div>
                  )}
                </section>
              ))}
              {groups[2]!.total > groups[2]!.items.length ? <BasedButton label={`All ${groups[2]!.total} finished runs`} variant="ghost" onClick={() => onNavigate({ name: "team", tab: "runs" })} /> : null}
            </div>
          </>}
        </section>

        <aside ref={aside} className="agents-col agents-preview" aria-label={composing ? "New task" : "Preview"} data-testid="agents-preview">
          <span className="agents-back"><BasedButton label="Back to tasks" variant="ghost" keys="Escape" icon={<Icon name="back" size={16} />} onClick={back} /></span>
          <div hidden={!composing}>
            <h2 className="t-section">Assign a task</h2>
            <TaskAssignment client={client} snap={snap} requested={composing ? request : undefined} ready={ui.ready} readOnly={readOnly} onNavigate={onNavigate} onCancel={back}
              onAssigned={(runID, owner) => {
                // Der neue Lauf ist gewählt; gehört er einem anderen Agenten, zeigt die Mitte wieder alle
                if (agentID && agentID !== owner) onNavigate({ name: "team" });
                setClosed((c) => c.filter((x) => x === "finished"));
                setPicked(runID);
                closeForm();
                list.current?.focus({ preventScroll: true });
              }} />
          </div>
          {composing ? null : item ? <Preview key={item.id} {...p} item={item} asking={asking} onAsk={(on) => { if (on) setPicked(item.id); setAsking(on); }} onOpen={() => open(item)} onRun={setPicked} />
            : <p className="t-desc agents-nothing">Choose a task to see its steps and result.</p>}
        </aside>
      </div>
    </div>
  );
}

/** Offen: Punkt. Beendet: Zeichen, damit „fertig“ und „gescheitert“ nicht nur an der Farbe hängen. */
function Mark({ tone }: { tone: WorkTone }) {
  return <StatusCircle state={tone === "danger" ? "needs" : circleOf(tone)} />;
}

/** Rechte Spalte: was die gewählte Aufgabe tut und was man jetzt mit ihr tun kann. */
function Preview({ client, snap, now, rt, ui, readOnly, item, asking, onAsk, onOpen, onRun, onNavigate }: Props & {
  item: WorkItem; asking: boolean; onAsk: (on: boolean) => void; onOpen: () => void; onRun: (id: string) => void;
}) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const follow = useFollowUp(client, item.runID ?? item.id);
  // Die Vorschau hängt an der gewählten Aufgabe: Ist sie weg, gehört die Auswahl jemand anderem (Astra Runde 2, E5-007).
  const shown = useRef(false);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const act = (f: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    f().catch((e: unknown) => setError(text(e))).finally(() => setBusy(false));
  };
  const written = useRunWritten(client, item.runID, snap.runs.some((x) => x.id === item.runID && isRunFinished(x.data.status)));
  const head = <header className="agents-preview-head">
    <h2>{item.title}</h2>
    <p className="t-desc"><Mark tone={item.tone} />{item.agent} · {item.state}</p>
  </header>;

  if (item.kind === "request") return <>{head}
    {item.note ? <p>{item.note}</p> : null}
    <span className="agents-actions"><BasedButton label="Review in Inbox" keys="Enter" onClick={onOpen} /></span>
  </>;
  if (item.kind === "task") {
    const task = snap.tasks.find((t) => t.id === item.taskID);
    return <>{head}{task ? <AgentRequest snap={snap} task={task} runner={rt.runner} readOnly={readOnly} onSettings={() => onNavigate({ name: "settings", page: "agents" })} /> : null}</>;
  }

  const d = agentDetail(item.runID!, snap, now);
  if (!d) return head;
  const r = d.run.data;
  const review = reviewRun(snap, d.run.id);
  const approvals = ui.approvals.filter((a) => a.runID === d.run.id);
  const ended = r.status === "done" || r.status === "failed" || r.status === "cancelled";
  const retry = !readOnly && review?.retry && canRetry({ status: r.status, kind: r.kind, retryBlocked: !review.retry });
  const canFollow = !readOnly && ended && !r.external && (r.kind === "subagent" || r.kind === "schedule");
  const send = () => act(async () => {
    const sent = await follow.send();
    if (!sent || sent.more || !shown.current) return;
    onAsk(false);
    onRun(sent.id);
  });
  const origin = [typeof r.squadID === "string" ? snap.squads?.find((q) => q.id === r.squadID)?.name : undefined, d.project?.name].filter(Boolean).join(" · ");
  const same = r.instructions?.trim() === item.title.trim();
  return <>
    {head}
    {r.model || origin ? <p className="t-desc agents-origin">{r.model ? <ModelName model={r.model} /> : null}{r.model && origin ? " · " : ""}{origin}</p> : null}
    <RunWait run={r} now={now} running={snap.runs.filter((x) => x.data.status === "running" && x.data.kind !== "chat" && x.data.kind !== "main").length} />
    {approvals.length ? approvals.map((a) => <section key={a.callID} aria-label="Needs you" className="agents-approval">
      <RunApproval client={client} snap={snap} run={d.run} approval={a} agents={rt.agents} onNavigate={onNavigate} onError={setError} />
    </section>) : r.status === "needsYou" && r.approval ? <p>{approvalText(r.approval.name, r.approval.arguments, askedPage(r.approval.arguments))}. Open the run to decide.</p> : null}
    {r.result && ended ? <section aria-label={r.status === "failed" ? "What went wrong" : "Result"}>
      <h3 className="t-label">{r.status === "failed" ? "What went wrong" : "Result"}</h3>
      {written?.pageOnly ? <RunWrittenPages client={client} written={written} readOnly={readOnly} onOpenPage={(id) => onNavigate({ name: "page", id })} />
        : <AgentText text={r.result} testID="agents-result" />}
    </section> : null}
    {(review?.status === "failed" || review?.status === "cancelled") && review.blocked ? <p className="t-desc">Retry blocked · {review.blocked}</p> : null}
    {error ? <p role="alert" className="routine-error t-desc">{error}</p> : null}
    <span className="agents-actions">
      <BasedButton label="Open run" keys="Enter" onClick={onOpen} />
      {canFollow ? <span data-key="follow"><BasedButton label="Follow up" keys="F" onClick={() => onAsk(true)} /></span> : null}
      {retry ? <span data-key="retry"><BasedButton label="Try again" keys="R" busy={busy} onClick={() => act(() => client.agents({ op: "retryRun", id: d.run.id, attempt: review!.attempt }))} /></span> : null}
      {!readOnly && canStop({ status: r.status }) ? <span data-key="stop"><BasedButton label="Stop" keys="Shift+Backspace" busy={busy}
        onClick={() => act(() => rt.stopRun(d.run.id))} /></span> : null}
      {r.taskRowID ? <BasedButton label="Open task" variant="ghost" onClick={() => onNavigate({ name: "page", id: r.taskRowID! })} /> : null}
      {ended && !written?.pageOnly ? <WrittenPages client={client} run={d.run} skip={r.taskRowID} onOpen={(id) => onNavigate({ name: "page", id })} /> : null}
    </span>
    {asking && canFollow ? <form className="agents-follow" aria-label="Follow up" onSubmit={(e) => { e.preventDefault(); send(); }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onAsk(false); }
        if (e.key === "Enter" && !e.shiftKey && e.target instanceof HTMLTextAreaElement) { e.preventDefault(); send(); }
      }}>
      <BasedTextArea label="Next step" value={follow.text} onChange={follow.setText} rows={3} autoFocus placeholder={r.status === "done" ? "Now turn this into a short summary" : "Try again with only the first part"} />
      <span className="agents-actions"><BasedButton label="Send" variant="primary" keys="Enter" busy={busy || follow.busy} disabled={!follow.text.trim()} onClick={send} /><BasedButton label="Cancel" variant="ghost" keys="Escape" onClick={() => onAsk(false)} /></span>
    </form> : null}
    {r.instructions && !same ? <section aria-label="Task text"><h3 className="t-label">Task</h3><TaskText text={r.instructions} /></section> : null}
    <Steps client={client} run={d.run} now={now} />
  </>;
}

/** Was der Agent der Reihe nach getan hat: Beginn, Werkzeuge und Texte aus dem Transkript, Ende. */
function Steps({ client, run, now }: { client: StoreClient; run: Rec<RunData>; now: number }) {
  const { data: r } = run;
  const start = toMs(r.startedAt), end = r.endedAt !== undefined ? toMs(r.endedAt) : undefined;
  const events = useRunEvents(client, r.chatID, isRunFinished(r.status));
  const { steps } = runLanes(events, { startMs: start, endMs: end, nowMs: now });
  const time = (ms: number | undefined) => <span className="t-meta">{ms === undefined ? "" : clock(ms)}</span>;
  return <section aria-label="Steps">
    <h3 className="t-label">Steps</h3>
    <ol className="agents-steps" data-testid="agents-steps">
      <li>{time(start)}<span>{r.status === "queued" ? "Queued" : "Started"}</span></li>
      {steps.map((s) => <li key={s.id} data-failed={s.ok === false ? "" : undefined}>{time(s.atMs)}<span>{s.label}{s.detail ? <span className="t-desc"> {s.detail}</span> : null}</span></li>)}
      {end !== undefined ? <li>{time(end)}<span>{r.status === "done" ? "Done" : r.status === "cancelled" ? "Stopped" : "Failed"} after {elapsed(end - start)}</span></li>
        : r.status === "needsYou" ? <li>{time(undefined)}<span>Waits for your answer</span></li> : null}
    </ol>
  </section>;
}
