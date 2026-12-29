// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ (Elija 11.12.2026, Vorbild: Agenten und Squads einer Management-Plattform): eigene Agenten mit Rolle
// und Anweisungen, Squads aus Agenten mit einer Leitung, und „Assign task“ – die Aufgabe wird ein Lauf, den Based im
// Hintergrund abarbeitet (bei einem Squad verteilt die Leitung). Darunter die letzten Aufgaben mit Stand; ein Klick
// öffnet den Lauf. Alles liegt als Records im Workspace (synct); gerechnet wird in ./model.ts und @based/brain.
import { decisionRows } from "../inbox/forYouRows.js";
import { commandVisible } from "../shell/beta.js";
import { keptForm } from "../shell/keptForm.js";
import { settleApproval } from "../home/settleApproval.js";
import { dateText } from "@based/core";
import { runUndoable } from "../shell/pageUndo.js";
import { circleOf, StatusCircle } from "@based/ui";
import { TaskAssignment } from "./TaskAssignment.js";
import { WriteTargets } from "./WriteTargets.js";
import { AgentDesigner } from "./AgentDesigner.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { onAssignRequest, takeAssign } from "./commands.js";
import { AreaActions } from "../shell/AreaActions.js";
import { useCreateIntent } from "../shell/createIntent.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { RuntimesView } from "./RuntimesView.js";
import { SkillsView } from "./SkillsView.js";
import { ModelName } from "../connections/ConnectionIcon.js";
import { runtimeRows } from "./runtimes.js";
import { BrainClient } from "../brain/client.js";
import { type AgentSnapshot, type Connection, type SkillRecord, type Assignee } from "@based/brain";
import { EmptyDesk } from "../screens/Desk.js";
import { BasedButton, BasedToolbar, BasedSwitcher, BasedCheck, BasedConfirm, BasedEmpty, BasedField, BasedInlineForm, BasedTextArea, BasedListRow } from "@based/ui/astryx";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { aiConfig } from "../chat/aiConfig.js";
import { Icon } from "../icons.js";
import "../components/backlinks.css";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { analyticsChoice } from "./analyticsView.js";
import { analytics, buckets, bucketsLabel, compact, duration, euro, heatmap, metricOf, metricText, METRICS, PERIODS, type Analytics, type AnalyticsRow, type Metric } from "./analytics.js";
import { ModelPicker } from "../chat/ModelPicker.js";
import { agentRows, PRESENCE_LABEL, squadRows, workRows, type Presence } from "./model.js";
import { RoutineEditor } from "./RoutineEditor.js";
import { SquadEditor } from "./SquadEditor.js";
import { SquadsBoard, SquadSuggestions } from "./SquadsBoard.js";
import type { SquadSuggestion } from "./squadSuggest.js";
import { RoutinesView } from "./RoutinesView.js";
import { PlansView } from "./PlansView.js";
import { AgentsView } from "./AgentsView.js";
import { RunsDatabase } from "./RunsDatabase.js";
import { TeamSidebar } from "./TeamSidebar.js";
import { compareEdit, useClash } from "./edits.js";
import { refreshPlanUsage, usageWarnings, usePlanUsage, warningText } from "./planUsage.js";
import { TAB_KEYS, TABS, type Tab } from "./tabs.js";
import { MemoryView } from "./MemoryView.js";
import { NewPlanForm } from "./PlanForms.js";
import type { RoutinePreset } from "./routines.js";
import { useNow } from "../home/hooks.js";
import { useTeamKeys } from "./keys.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import "./team.css";

const TAB_IDS: readonly string[] = TABS.map((t) => t.id);
type Editing =
  | { kind: "agent"; id?: string }
  | { kind: "squad"; id?: string; preset?: SquadSuggestion }
  | { kind: "routine"; id?: string; preset?: RoutinePreset }
  | { kind: "plan" };

const FORM_TAB: Readonly<Record<Editing["kind"], Tab>> = { agent: "agents", squad: "squads", routine: "routines", plan: "plans" };

const SAME = "same";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function TeamScreen({ client, state, onNavigate, planID, tabID, itemID }: { client: StoreClient; state: ShellState; onNavigate: (r: Route) => void; /** Agents → Plans mit diesem Plan (#team-plan-<id>). */ planID?: string | undefined; /** Offener Reiter aus der Adresse (#team-runs). */ tabID?: string | undefined; /** Agent, Squad oder Routine aus einem Link (#team-squads/<id>). */ itemID?: string | undefined }) {
  const snap = state.agents;
  const rt = tasksRuntime(client);
  const ui = useSyncExternalStore(rt.subscribe, rt.getState);
  const fromRoute: Tab = planID ? "plans" : TABS.find((t) => t.id === tabID)?.id ?? "agents";
  const [tab, setTabState] = useState<Tab>(fromRoute);
  // Ein Link auf einen Plan oder Reiter öffnet ihn (auch wenn der Bereich schon offen ist)
  useEffect(() => { setTabState(fromRoute); }, [fromRoute]);
  // Der Reiter steht in der Adresse (#team-runs): „Zurück“ aus einem Lauf und Neuladen landen wieder hier
  const nav = useRef(onNavigate);
  nav.current = onNavigate;
  // Erst die Navigation: sie fragt nach einem ungespeicherten Formular. Der Reiter folgt der Adresse.
  const setTab = useCallback((t: Tab) => { nav.current(t === "agents" ? { name: "team" } : { name: "team", tab: t }); }, []);
  const root = useRef<HTMLDivElement>(null);
  // Link auf einen Agenten, Squad oder eine Routine: deren Zeile wird sichtbar, bekommt den Fokus und ist markiert
  const [target, setTarget] = useState<string | undefined>(itemID);
  const found = useRef<string | undefined>(undefined);
  useEffect(() => { setTarget(itemID); }, [itemID]);
  useEffect(() => {
    // Einmal je Link: Jeder neue Stand der Läufe holte sonst den Fokus aus dem Feld, in dem man schreibt (Astra Runde 2, E5-025).
    if (!target) { found.current = undefined; return; }
    if (found.current === target) return;
    let tries = 0;
    let frame = 0;
    const find = () => {
      const el = root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(target)}"]`);
      if (!el) { if (tries++ < 60) frame = requestAnimationFrame(find); return; }
      el.scrollIntoView({ block: "nearest" });
      el.focus({ preventScroll: true });
      found.current = target;
    };
    find();
    return () => cancelAnimationFrame(frame);
  }, [target, tab, snap]);
  /** Der gewählte Agent: „Assign task“ im Kopf meint ihn wie der Knopf an ihm (Astra, 26.12.2026, Befund 4). */
  const chosen = useRef<string | undefined>(undefined);
  const agentKeys = useRef<((e: KeyboardEvent) => boolean) | undefined>(undefined);
  useTeamKeys(root, { own: agentKeys, tabs: TAB_IDS, onTab: useCallback((id: string) => setTab(TABS.find((t) => t.id === id)?.id ?? "agents"), [setTab]) });
  const [editing, setEditing] = useState<Editing>();
  // Etappe 7: Reiter „Memory“ auf einen Agenten beschränkt (Knopf „Memory“ an seiner Zeile)
  const [memoryOf, setMemoryOf] = useState<string>();
  // Als Objekt: derselbe Empfänger zweimal hintereinander öffnet das Formular wieder
  // Mit dem Reiter, für den er gilt: Was unter Squads vergeben wurde, öffnet nicht unter Agents noch einmal ein Formular (E5-016).
  const [wish, setRecipient] = useState<{ to: Assignee | "auto"; at: "agents" | "squads" }>();
  const recipient = wish?.at === tab ? wish : undefined;
  useEffect(() => { if (tab !== "squads") setRecipient((w) => (w?.at === "squads" ? undefined : w)); }, [tab]);
  const readOnly = state.status.state === "readonly";
  // Ausgefüllt wird an der Stelle der Liste, nicht in einem Fenster (Elija 22.12.2026); ein Wechsel des Reiters schließt es.
  useEffect(() => { setEditing(undefined); }, [tab]);
  const form = snap && editing && FORM_TAB[editing.kind] === tab ? editing : undefined;
  const closeForm = () => setEditing(undefined);
  const assign = useCallback((to: Assignee | "auto", at: "agents" | "squads" = "agents") => {
    setTarget(undefined);
    setRecipient({ to, at });
  }, []);
  // ⌘K, Tastatur und Zeilenaktionen fokussieren dasselbe Feld.
  useEffect(() => {
    const take = () => { const c = takeAssign(); if (c) assign(c.to); };
    take();
    return onAssignRequest(take);
  }, [assign]);
  // „Create“ öffnet das Formular der Art selbst, nicht den Knopf im Kopf: der steht beim ersten Einhängen noch nicht.
  const canCreate = useContext(ActivePane) && !!snap && state.status.state !== "readonly";
  useCreateIntent("agent", () => setEditing({ kind: "agent" }), canCreate && tab === "agents");
  useCreateIntent("squad", () => setEditing({ kind: "squad" }), canCreate && tab === "squads");
  useCreateIntent("routine", () => setEditing({ kind: "routine" }), canCreate && tab === "routines");
  useCreateIntent("plan", () => setEditing({ kind: "plan" }), canCreate && tab === "plans");
  const loadError = useSnapshot(client, "agents", state.ready && !snap);

  const now = useNow(60_000);
  const notifications = snap?.notifications;
  const waiting = useMemo(() => notifications ? decisionRows(notifications).length : 0, [notifications]);
  const agents = useMemo(() => (snap ? agentRows(snap, now) : []), [snap, now]);
  const squads = useMemo(() => (snap ? squadRows(snap) : []), [snap]);
  const work = useMemo(() => (snap && (tab === "squads" || tab === "routines") ? workRows(snap, 12, tab) : []), [snap, tab]);
  // Agents → Runs: Zahl an der Leiste = offene Läufe (wartet auf dich, läuft, eingereiht)
  const [{ period, metric }, choose] = useState(analyticsChoice.get);
  useEffect(() => analyticsChoice.set({ period, metric }), [period, metric]);
  const setPeriod = (next: string | ((p: string) => string)) => choose((c) => ({ ...c, period: typeof next === "function" ? next(c.period) : next }));
  const setMetric = (next: Metric | ((m: Metric) => Metric)) => choose((c) => ({ ...c, metric: typeof next === "function" ? next(c.metric) : next }));
  const stats = useMemo(() => (snap ? analytics(snap, now, PERIODS.find((p) => p.id === period)?.days) : undefined), [snap, now, period]);
  const usage = usePlanUsage();
  const usageWarn = usageWarnings(usage);
  const runtimes = useMemo(() => (tab === "runtimes" ? runtimeRows(aiConfig().models(), snap, now) : []), [tab, snap, now]);
  const heat = useMemo(() => (snap && tab === "analytics" ? heatmap(snap, now) : undefined), [snap, now, tab]);
  // Analytics per Tastatur: T wechselt den Zeitraum, M die Größe (Runs, Cost, Tokens, Run time)
  // Codex-Review F08: in der geteilten Ansicht hört nur die aktive Hälfte auf die Tasten
  const paneActive = useContext(ActivePane);
  useEffect(() => {
    if (!paneActive) return;
    if (tab !== "analytics") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || ownsPlainKeys(e.target)) return;
      const next = <T,>(list: readonly T[], cur: T) => list[(list.indexOf(cur) + 1) % list.length]!;
      if (e.key === "t") { e.preventDefault(); setPeriod((p) => next(PERIODS.map((x) => x.id), p)); }
      if (e.key === "m") { e.preventDefault(); setMetric((m) => next(METRICS.map((x) => x.id), m)); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [tab, paneActive]);
  const open = (n: number) => (n ? <span className="t-meta team-open">{n} open</span> : null);

  return (
    <div className="content" data-testid="team-screen" data-fill={(tab === "agents" || tab === "runs") && !form ? tab : undefined} ref={root}>
      <TeamSidebar current={tab} onTab={setTab} />
      <div className="column">
        {/* Titel und Aktionen stehen in der einen Kopfzeile der Fläche (AreaTopbar); „N“ drückt die Hauptaktion. */}
        {tab === "skills" ? null : <AreaActions main={!snap || form || readOnly ? undefined
          // Agents und Runs zeigen Aufgaben: dort vergibt man eine. Einen neuen Agenten legt man am Ende der Agentenliste an.
          : tab === "agents" ? { label: "Assign task", icon: null, onClick: () => assign(chosen.current ? { agentID: chosen.current } : "auto") }
          : tab === "runs" ? { label: "Assign task", icon: null, onClick: () => { setTab("agents"); assign("auto"); } }
          : tab === "squads" ? { label: "New squad", onClick: () => setEditing({ kind: "squad" }) }
          : tab === "routines" ? { label: "New routine", onClick: () => setEditing({ kind: "routine" }) }
          : tab === "plans" ? { label: "New plan", onClick: () => setEditing({ kind: "plan" }) } : undefined}>
          {!form && waiting > 0 && (tab === "agents" || tab === "runs" || tab === "squads") && commandVisible("notifications")
            ? <BasedButton label={"Needs you " + waiting} variant="ghost" onClick={() => onNavigate({ name: "notifications", at: "needsYou" })} /> : null}
        </AreaActions>}
        {!snap || !form ? null
          : form.kind === "agent" ? <AgentForm key={form.id ?? "new"} client={client} snap={snap} id={form.id} onClose={closeForm} />
          : form.kind === "squad" ? <SquadEditor key={form.id ?? "new"} client={client} snap={snap} id={form.id} preset={form.preset} onClose={closeForm} onCreated={id => assign({ squadID: id }, "squads")} />
          : form.kind === "routine" ? <RoutineEditor key={form.id ?? "new"} client={client} snap={snap} id={form.id} preset={form.preset} onClose={closeForm} onNavigate={onNavigate} />
          : <NewPlanForm client={client} snap={snap} onClose={closeForm} onCreated={(id) => onNavigate({ name: "team", plan: id })} />}
        {/* Die Liste bleibt darunter stehen (Auswahl, Rollstand, Fokus), hört solange aber auf keine Taste. */}
        <ActivePane.Provider value={paneActive && !form}><div className="form-behind" hidden={!!form}>
        {tab === "squads" && snap ? <div hidden={!recipient}>
          {/* Erst nach „Assign task“ an einem Squad: vorher stand das Formular leer über der Liste (22.12.2026). */}
          <TaskAssignment client={client} snap={snap} requested={recipient} onAssigned={() => undefined} onCancel={() => setRecipient(undefined)}
            ready={ui.ready} readOnly={readOnly} onNavigate={onNavigate} />
        </div> : null}
        {usageWarn.length ? (
          <p className="t-desc team-note team-usage-warning" data-testid="team-usage-warning">
            <StatusCircle state="needs" />
            <span>{usageWarn.map((w) => warningText(w, now)).join(" · ")}</span>
            {usageWarn.some((w) => w.stale) ? <BasedButton label="Check again" variant="ghost" onClick={refreshPlanUsage} /> : null}
            {tab === "runtimes" ? null : <BasedButton label="See usage" variant="ghost" onClick={() => setTab("runtimes")} />}
          </p>
        ) : null}

        {tab === "agents" ? (
          snap ? <AgentsView client={client} snap={snap} now={now} agents={agents} rt={rt} ui={ui} readOnly={readOnly} target={target} selected={itemID} request={recipient} onAssign={assign} onAssignDone={() => setRecipient(undefined)}
            keys={agentKeys} chosen={chosen} onNavigate={onNavigate} onNewAgent={() => setEditing({ kind: "agent" })} onEdit={(id) => setEditing({ kind: "agent", id })} onMemory={(id) => { setMemoryOf(id); setTab("memory"); }} />
            : loadError ?? <p className="t-desc" role="status">Loading agents…</p>
        ) : !snap && (tab === "routines" || tab === "plans" || tab === "squads") ? (
          loadError ?? <p className="t-desc" role="status">Loading {tab}…</p>
        ) : tab === "memory" ? (
          <MemoryView client={client} snap={snap} only={memoryOf} onShowAll={() => setMemoryOf(undefined)} onNavigate={onNavigate} />
        ) : tab === "skills" ? (
          <SkillsView client={client} state={state} readOnly={readOnly} onNavigate={onNavigate} />
        ) : tab === "routines" ? (
          <RoutinesView readOnly={readOnly} target={target} client={client} snap={snap} onEdit={(t) => setEditing({ kind: "routine", ...t })} />
        ) : tab === "runtimes" ? (
          <RuntimesView rows={runtimes} now={now} usage={usage} onSetup={() => onNavigate({ name: "settings", page: "agents" })} />
        ) : tab === "runs" ? (
          <RunsDatabase client={client} state={state} native={{ page: "runs", title: "Runs", tabs: TABS.map((t) => ({ id: t.id, label: t.label })), tab, onTab: (id) => setTab(id as Tab) }} />
        ) : tab === "plans" ? (
          <PlansView readOnly={readOnly} client={client} snap={snap} planID={planID} titles={state.titles} onNavigate={onNavigate} onNewPlan={() => setEditing({ kind: "plan" })} />
        ) : tab === "analytics" ? (
          stats && heat ? <AnalyticsView a={stats} heat={heat} period={period} onPeriod={setPeriod} metric={metric} onMetric={setMetric} /> : null
        ) : squads.length === 0 ? (
          <BasedEmpty testID="team-squads-empty" figure={<EmptyDesk area="squads" />} title="No squads yet" description="A squad is a group of agents with a lead. Give it a task and the lead shares it out."
            {...(readOnly ? {} : { action: { label: "New squad", keys: "N", onClick: () => setEditing({ kind: "squad" }) } })} />
        ) : (
          <ul className="team-rows" aria-label="Squads" data-testid="team-squads">
            {squads.map((q) => (
              <BasedListRow key={q.id} as="li" ariaLabel={q.name} title={q.name} {...(target === q.id ? { tabIndex: -1 } : {})}
                data={{ item: q.id, object: `squad:${q.id}`, target: target === q.id ? "" : undefined }}
                icon={<Icon name="teamspace" size={16} />} description={q.detail}
                extra={<>
                  <span className="team-squad-dots" role="img" aria-label={`${q.working} of ${q.members.length} working`} data-testid="team-squad-presence">
                    {q.members.map((m) => <span key={m.id} title={`${m.name}${m.lead ? " (lead)" : ""}: ${PRESENCE_LABEL[m.presence]}`}><PresenceDot presence={m.presence} /></span>)}
                  </span>
                  {open(q.open)}
                </>} actionsShown="always" actions={readOnly ? undefined : <>
                  <BasedButton label="Assign task" variant="ghost" ariaLabel={`Assign a task to ${q.name}`} onClick={() => assign({ squadID: q.id }, "squads")} />
                  <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${q.name}`} onClick={() => setEditing({ kind: "squad", id: q.id })} />
                </>} />
            ))}
          </ul>
        )}
        {tab === "squads" && snap ? <SquadsBoard client={client} snap={snap} now={now} readOnly={readOnly} approvals={ui.approvals} decide={(run, call, tool, ok) => settleApproval(client, rt.agents, { runID: run, callID: call, tool }, ok ? "allow" : "deny")}
          onNavigate={onNavigate} onEdit={(id) => setEditing({ kind: "squad", id })} /> : null}
        {tab === "squads" && snap && !readOnly ? <SquadSuggestions client={client} snap={snap} onReview={(preset) => setEditing({ kind: "squad", preset })} /> : null}

        {!work.length ? null : <section className="team-work" aria-label="Recent tasks">
          <h2 className="t-section">Recent tasks</h2>
            <ul className="team-rows" data-testid="team-work">
              {work.map((w) => (
                <BasedListRow key={w.runID} as="li" ariaLabel={w.title} title={w.title} data={{ status: w.status }}
                  icon={<StatusCircle state={circleOf(w.status)} />}
                  iconTone={w.status === "failed" || w.status === "needsYou" ? "danger" : "muted"}
                  description={`${w.who} · ${w.label}${w.result ? ` · ${w.result}` : ""}`} onClick={() => onNavigate(w.rowID ? { name: "page", id: w.rowID } : { name: "agent", id: w.runID })}
                  actions={<BasedButton label="Open" variant="ghost" ariaLabel={`Open ${w.title}`} onClick={() => onNavigate({ name: "agent", id: w.runID })} />} />
              ))}
            </ul>
        </section>}
        </div></ActivePane.Provider>
        {form || tab === "plans" || tab === "runs"
          ? null /* PlansView und die Datenbank der Läufe zeigen ihre Tasten selbst */
          : tab === "runtimes" || tab === "memory" || tab === "skills"
          ? <AreaKeys testID="team-keys" hints={[{ keys: TAB_KEYS, label: "switch tab" }]} />
          : tab === "analytics"
          ? <AreaKeys testID="team-keys" hints={[{ keys: "T", label: "period" }, { keys: "M", label: "runs, cost, tokens, time" }, { keys: TAB_KEYS, label: "switch tab" }]} />
          : tab === "routines"
          // Codex-Review F12: Routinen-Zeilen haben Run now und Pause/Resume, kein Assign task
          ? <AreaKeys testID="team-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "edit" }, { keys: "R", label: "run now" }, { keys: "P", label: "pause or resume" }, { keys: "N", label: "new" }, { keys: TAB_KEYS, label: "switch tab" }]} />
          : tab === "agents"
          ? <AreaKeys testID="team-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open run" }, { keys: "N", label: "assign task" }, { keys: TAB_KEYS, label: "switch tab" }]} />
          : <AreaKeys testID="team-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "A", label: "assign task" }, { keys: "N", label: "new" }, { keys: TAB_KEYS, label: "switch tab" }]} />}
      </div>
    </div>
  );
}

function PresenceDot({ presence }: { presence: Presence }) {
  return <span className="team-presence" data-presence-dot={presence}><StatusCircle state={circleOf(presence)} size={16} /></span>;
}

export function AgentForm({ client, snap, id, onClose: closed }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; onClose: () => void }) {
  const cur = id ? snap.agents?.find((a) => a.id === id) : undefined;
  const read = (a: typeof cur) => ({ Name: a?.name ?? "", Role: a?.data.role ?? "", Instructions: a?.data.instructions ?? "", Model: { ref: a?.data.model ?? SAME, account: a?.data.account },
    Skills: a?.data.skills ?? [], Connections: a ? a.data.connections ?? null : [] });
  const [start] = useState(() => read(cur));
  const clash = useClash();
  const [opened] = useState({ name: cur?.name ?? "", role: cur?.data.role ?? "", instructions: cur?.data.instructions ?? "" });
  const [kept] = useState(() => keptForm("agent:" + (id ?? ""), opened));
  const onClose = () => { kept.drop(); closed(); };
  const [name, setName] = useState((kept.begun ?? opened).name);
  const [originalScope] = useState(cur?.data.writeScope);
  const [scope, setScope] = useState(originalScope);
  const [role, setRole] = useState((kept.begun ?? opened).role);
  const [instructions, setInstructions] = useState((kept.begun ?? opened).instructions);
  useEffect(() => kept.keep({ name, role, instructions }), [kept, name, role, instructions]);
  const [model, setModel] = useState(cur?.data.model ?? SAME);
  const [account, setAccount] = useState(cur?.data.account);
  // Skills und Verbindungen je Agent (11.12.2026): feste Skills gehen in jeden Lauf; Verbindungen schränken ein (leer = alle freigegebenen).
  const [skills, setSkills] = useState<string[]>(cur?.data.skills ?? []);
  const [conns, setConns] = useState<string[] | null>(cur ? cur.data.connections ?? null : []);
  const [skillList, setSkillList] = useState<SkillRecord[]>([]);
  const [connList, setConnList] = useState<Connection[]>([]);
  // Nicht geladen ist nicht „keine“ (Astra Runde 2, E5-024)
  const [unread, setUnread] = useState<{ skills?: boolean; connections?: boolean }>({});
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let alive = true;
    setUnread({});
    void new BrainClient(client).skills().then((l) => { if (alive) setSkillList(l.filter((x) => x.enabled)); }, () => { if (alive) setUnread((u) => ({ ...u, skills: true })); });
    void client.agents<Connection[]>({ op: "connections" }).then((l) => { if (alive) setConnList(l.filter((c) => c.data.enabled && c.data.exposeToAgents)); }, () => { if (alive) setUnread((u) => ({ ...u, connections: true })); });
    return () => { alive = false; };
  }, [client, attempt]);
  const notLoaded = (what: string) => <p className="t-desc" role="alert">Could not load the {what}. What is chosen stays. <BasedButton label="Try again" variant="ghost" onClick={() => retry((n) => n + 1)} /></p>;
  const toggle = (list: readonly string[], id: string, on: boolean) => (on ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id));
  const [error, setError] = useState<string>();
  const [clashed, setClashed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = () => {
    if (busy || designing) return;
    if (!name.trim()) return setError("Give the agent a name.");
    const changed = JSON.stringify(scope) !== JSON.stringify(originalScope);
    // Nur was hier geändert wurde: Modell oder Rolle, die inzwischen woanders gesetzt sind, bleiben (E5-010).
    const mine = { Name: name.trim(), Role: role, Instructions: instructions, Model: { ref: model, account }, Skills: skills, Connections: conns };
    const edit = compareEdit(start, mine, read(cur)), stop = cur && clash(edit.clashes, read(cur));
    if (stop) return setClashed(stop);
    if (cur && !changed && !edit.changed.length) return onClose();
    const has = (k: keyof typeof mine) => edit.changed.includes(k);
    const patch = { ...(has("Name") ? { name } : {}), ...(has("Role") ? { role } : {}), ...(has("Instructions") ? { instructions } : {}),
      ...(has("Model") ? { model: model === SAME ? "" : model, account: account ?? null } : {}), ...(has("Skills") ? { skills } : {}), ...(has("Connections") ? { connections: conns } : {}),
      ...(changed ? { writeScope: scope ?? null } : {}) };
    setBusy(true);
    const input = { ...(changed ? { writeScope: scope ?? null } : {}), name, role, instructions, model: model === SAME ? "" : model, account: account ?? null, skills, connections: conns };
    client.agents(id ? { op: "updateAgent", id, patch, ...(changed ? { expectedScope: originalScope ?? null } : {}) } : { op: "createAgent", input }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <>
      <BasedInlineForm onClose={onClose} title={id ? "Edit agent" : "New agent"} busy={busy || designing} testID="team-agent-form" restored={!!kept.begun} onSubmit={save}
        actions={<>
          {id ? <BasedButton label="Remove agent" variant="danger" onClick={() => setRemoving(true)} disabled={busy || designing} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create agent"} variant="primary" onClick={save} busy={busy} disabled={designing} keys="Mod+Enter" />
        </>}>
        <AgentDesigner client={client} snap={snap} skills={skillList} connections={connList} editing={!!cur}
          current={{ name, role, instructions }} onBusy={setDesigning}
          onApply={(draft) => { setName(draft.name); setRole(draft.role); setInstructions(draft.instructions); setError(undefined); }} />
        <fieldset disabled={designing} className="agent-edit-fields">
        <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} autoFocus required {...(error ? { error } : {})} onEnter={save} />
        <BasedField label="Role" value={role} onChange={setRole} onEnter={save} />
        <BasedTextArea label="Instructions" value={instructions} onChange={setInstructions} rows={5} />
        <div className="agent-edit-model">
        <ModelPicker config={aiConfig()} testID="team-agent-model" fixed={{ value: model, id: SAME, label: "Task default",
          detail: "", scope: "This agent and its routines · After saving", account, onChange: (ref, next) => { setModel(ref); setAccount(next); } }} />
        </div>
        <p className="t-desc">Applies to future runs, including routines run by this agent.</p>
        <fieldset className="team-members" data-testid="team-agent-skills">
          <legend className="t-meta">Skills</legend>
          {skillList.length
            ? skillList.map((x) => <BasedCheck key={x.id} label={x.name} {...(x.description ? { description: x.description } : {})} checked={skills.includes(x.id)} onChange={(on) => setSkills((l) => toggle(l, x.id, on))} />)
            : unread.skills ? null : <p className="t-meta">None available</p>}
          {unread.skills ? notLoaded("skills") : null}
        </fieldset>
        <fieldset className="team-members" data-testid="team-agent-connections">
          <legend className="t-meta">Connections</legend>
          {connList.length ? (
            <>
              <BasedCheck label="All connections shared with agents" checked={conns === null} onChange={(on) => setConns(on ? null : connList.map((c) => c.id))} />
              {conns !== null ? connList.map((c) => <BasedCheck key={c.id} label={c.name} checked={conns.includes(c.id)} onChange={(on) => setConns((l) => toggle(l ?? [], c.id, on))} />) : null}
            </>
          ) : unread.connections ? null : <p className="t-meta">None shared</p>}
          {unread.connections ? notLoaded("connections") : null}
        </fieldset>
        <WriteTargets client={client} value={scope} change={setScope} />
        </fieldset>
        {clashed ? <p className="t-desc routine-error" role="alert">{clashed}</p> : null}
      </BasedInlineForm>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "agent"}?`}
        description="Completed tasks stay. Its routines are paused until you choose who runs them. The main agent takes over any squads this agent leads." actionLabel="Remove agent"
        onConfirm={async () => { await runUndoable(client, { op: "agents", q: { op: "deleteAgent", id: id! } }, `Removed ${cur?.name ?? "agent"}`); onClose(); }} />
    </>
  );
}

export function AnalyticsTable({ title, rows, testID, metric, models }: { models?: boolean; title: string; rows: readonly AnalyticsRow[]; testID: string; metric: Metric }) {
  if (!rows.length) return null;
  const ranked = [...rows].sort((a, b) => metricOf(b, metric) - metricOf(a, metric) || a.name.localeCompare(b.name));
  // „Share“ ist der Anteil an allem, nicht am größten (Astra Runde 2, E5-032)
  const sum = ranked.reduce((n, r) => n + metricOf(r, metric), 0) || 1;
  return (
    <section className="team-stats-table" aria-label={title} data-testid={testID}>
      <h2 className="t-section">{title}</h2>
      <table className="team-table">
        <thead><tr><th scope="col">Name</th><th scope="col" className="team-rank-head">Share of {METRICS.find((m) => m.id === metric)!.label.toLowerCase()}</th><th scope="col">Runs</th><th scope="col">Done</th><th scope="col">Failed</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr></thead>
        <tbody>
          {ranked.map((r) => (
            <tr key={r.key}>
              <th scope="row">{models ? <ModelName model={r.key}>{r.name}</ModelName> : r.name}</th>
              <td className="team-rank" title={`${Math.round((metricOf(r, metric) / sum) * 100)} %`}><span className="team-rank-track" aria-hidden="true"><span className="team-rank-bar" style={{ width: `${Math.round((metricOf(r, metric) / sum) * 100)}%` }} /></span></td>
              <td>{r.runs}</td><td>{r.done}</td><td>{r.failed}</td><td>{compact(r.tokens)}</td><td>{euro(r.costEUR)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const WEEKDAYS = ["Mon", "", "Wed", "", "Fri", "", ""];
function AnalyticsView({ a, heat, period, onPeriod, metric, onMetric }: { a: Analytics; heat: ReturnType<typeof heatmap>; period: string; onPeriod: (id: string) => void; metric: Metric; onMetric: (m: Metric) => void }) {
  const tiles = [
    { label: "Runs", value: String(a.runs), note: a.unfinished ? `${a.unfinished} open` : "" },
    { label: "Done", value: a.successRate === undefined ? String(a.done) : `${a.done} of ${a.done + a.failed}`, note: a.successRate === undefined ? "" : `${Math.round(a.successRate * 100)} %` },
    { label: "Failed", value: a.failureRate === undefined || !a.failed ? String(a.failed) : `${a.failed} of ${a.done + a.failed}`, note: a.failureRate === undefined || !a.failed ? "" : `${Math.round(a.failureRate * 100)} %` },
    { label: "Run time", value: duration(a.runMs), note: "" },
    { label: "Tokens", value: compact(a.tokens), note: "" },
    { label: "Cost", value: euro(a.costEUR), note: "" },
  ];
  const bars = buckets(a, metric);
  const peak = Math.max(...bars.map((b) => b.value), 0) || 1;
  const mid = Math.floor(bars.length / 2);
  const day = (ms: number) => dateText(ms, { day: "numeric", month: "short" });
  return (
    <section className="team-stats" aria-label="Analytics" data-testid="team-analytics">
      <BasedToolbar label="Analytics controls">
        <BasedSwitcher label="Period" items={PERIODS.map((p) => ({ id: p.id, label: p.label }))} value={period} onChange={onPeriod} testID="team-period" />
        <BasedSwitcher label="Chart shows" items={METRICS.map((m) => ({ id: m.id, label: m.label }))} value={metric} onChange={(id) => onMetric(id as Metric)} testID="team-metric" />
      </BasedToolbar>
      <dl className="team-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="team-tile"><dt className="t-meta">{t.label}</dt><dd><span className="t-section">{t.value}</span>{t.note ? <span className="t-meta">{t.note}</span> : null}</dd></div>
        ))}
      </dl>
      {/* Was die Balken zählen, wie hoch der höchste ist und was Rot heißt (Astra, 26. 12. 2026, Befund 66) */}
      {a.empty ? null : <p className="t-meta team-chart-head" data-testid="team-chart-head">
        <span>{METRICS.find((m) => m.id === metric)!.label} per {a.days.length <= 31 ? "day" : "week"} · highest {metricText(Math.max(...bars.map((b) => b.value)), metric)}</span>
        {bars.some((b) => b.failed) ? <span className="team-chart-legend"><span className="team-mix-key" data-failed="" aria-hidden="true" />Failed out of all runs</span> : null}
      </p>}
      <div className="team-chart" role="img" aria-label={bucketsLabel(a, metric, bars)} data-testid="team-chart" data-dense={bars.length > 20 ? "" : undefined}>
        {bars.map((d, i) => (
          <span key={d.startMs} className="team-chart-day" data-today={d.today ? "" : undefined} title={`${d.label}: ${metricText(d.value, metric)}${d.failed ? `, ${d.failed} failed` : ""}`}>
            <span className="team-chart-track">
              <span className="team-chart-bar" style={{ height: `${Math.round((d.value / peak) * 100)}%` }}>
                {d.failed ? <span className="team-chart-failed" style={{ height: `${Math.round((d.failed / d.value) * 100)}%` }} /> : null}
              </span>
            </span>
            <span className="t-meta">{i === 0 || d.today || i === mid ? d.label : "\u00a0"}</span>
          </span>
        ))}
      </div>
      {a.empty ? <p className="t-desc" data-testid="team-analytics-empty">No runs in this period. Assign a task or add a routine to get started.</p>
        : <p className="t-desc">Chats are excluded. Done and Failed are shares of the finished runs.</p>}
      <AnalyticsTable title="By agent" rows={a.byAgent} testID="team-by-agent" metric={metric} />
      <AnalyticsTable title="By model" rows={a.byModel} testID="team-by-model" models metric={metric} />
      {a.failures.length ? (
        <section className="team-failures" aria-label="Failures" data-testid="team-failures">
          <h2 className="t-section">Why runs failed</h2>
          <p className="t-desc">{a.failed} of {a.done + a.failed} finished runs failed{a.worst ? `, most of them with ${a.worst.name} (${a.worst.failed})` : ""}.</p>
          {a.failures.length > 1 ? <div className="team-mix" role="img" aria-label={`Failure reasons: ${a.failures.map((f) => `${f.label} ${f.count}`).join(", ")}`}>
            {a.failures.map((f, i) => <span key={f.key} className="team-mix-part" data-step={i} style={{ flexGrow: f.count }} />)}
          </div> : null}
          <ul className="team-mix-legend">
            {a.failures.map((f, i) => <li key={f.key} className="t-meta">{a.failures.length > 1 ? <span className="team-mix-key" data-step={i} aria-hidden="true" /> : null}{f.label} · {f.count}</li>)}
          </ul>
        </section>
      ) : null}
      <section className="team-heat-section" aria-label="Activity">
        <h2 className="t-section">Activity</h2>
        <div className="team-heat-wrap">
          <span className="team-heat-days t-meta" aria-hidden="true">{WEEKDAYS.map((d, i) => <span key={i}>{d}</span>)}</span>
          <div className="team-heat" role="img" aria-label={heat.label} data-testid="team-heat">
            {heat.weeks.map((w) => (
              <span key={w[0]!.startMs} className="team-heat-week">
                {w.map((c) => <span key={c.startMs} className="team-heat-cell" data-level={c.level} data-future={c.future ? "" : undefined} title={c.future ? undefined : `${day(c.startMs)}: ${c.count} ${c.count === 1 ? "run" : "runs"}`} />)}
              </span>
            ))}
          </div>
        </div>
        <p className="t-meta">{heat.total} {heat.total === 1 ? "run" : "runs"} in 26 weeks{heat.busiest ? ` · busiest day ${day(heat.busiest.startMs)} (${heat.busiest.count})` : ""}</p>
      </section>
    </section>
  );
}
