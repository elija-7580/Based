// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ (Elija 11.12.2026, Vorbild: Agenten und Squads einer Management-Plattform): eigene Agenten mit Rolle
// und Anweisungen, Squads aus Agenten mit einer Leitung, und „Assign task“ – die Aufgabe wird ein Lauf, den Based im
// Hintergrund abarbeitet (bei einem Squad verteilt die Leitung). Darunter die letzten Aufgaben mit Stand; ein Klick
// öffnet den Lauf. Alles liegt als Records im Workspace (synct); gerechnet wird in ./model.ts und @based/brain.
import { AiSettingsSection } from "../chat/AiSettingsSection.js";
import { ModelState } from "../components/ModelState.js";
import { AgentDesigner } from "./AgentDesigner.js";
import { useSnapshot } from "../shell/useSnapshot.js";
import { onAssignRequest, takeAssign } from "./commands.js";
import { AreaKeys } from "../shell/AreaFootKeys.js";
import { RuntimesView } from "./RuntimesView.js";
import { runtimeRows } from "./runtimes.js";
import { BrainClient } from "../brain/client.js";
import { MAIN_AGENT_ID, type AgentSnapshot, type Connection, type SkillRecord, type Assignee } from "@based/brain";
import { BasedButton, BasedSwitcher, BasedCheck, BasedConfirm, BasedDialog, BasedEmpty, BasedField, BasedPicker, BasedTextArea, BasedIconButton, BasedLinkRow, BasedListRow } from "@based/ui/astryx";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, useContext } from "react";
import { ActivePane } from "../shell/areaSidebar.js";
import { aiConfig } from "../chat/aiConfig.js";
import { Icon } from "../icons.js";
import "../components/backlinks.css";
import type { Route } from "../shell/router.js";
import { tasksRuntime } from "../tasks/runtime.js";
import type { ShellState, StoreClient } from "../worker/client.js";
import { analytics, buckets, bucketsLabel, compact, duration, euro, heatmap, metricOf, metricText, METRICS, PERIODS, type Analytics, type AnalyticsRow, type Metric } from "./analytics.js";
import { agentRows, elapsed, PRESENCE_LABEL, squadRows, teamCount, workingCount, workRows, type AgentRow, type Presence } from "./model.js";
import { RoutineDialog } from "./RoutineDialog.js";
import { SquadMap } from "./SquadMap.js";
import { RoutinesView } from "./RoutinesView.js";
import { PlansView } from "./PlansView.js";
import { AgentOverview } from "./AgentOverview.js";
import { RunsBoard } from "./RunsBoard.js";
import { TeamSidebar } from "./TeamSidebar.js";
import { usageWarnings, usePlanUsage, warningText } from "./planUsage.js";
import { TAB_KEYS, TABS, type Tab } from "./tabs.js";
import { MemoryView } from "./MemoryView.js";
import { NewPlanDialog } from "./PlanDialogs.js";
import type { RoutinePreset } from "./routines.js";
import { useNow } from "../home/hooks.js";
import { useTeamKeys } from "./keys.js";
import { ownsPlainKeys } from "../shell/goKeys.js";
import "./team.css";

const TAB_IDS: readonly string[] = TABS.map((t) => t.id);
type Editing =
  | { kind: "agent"; id?: string }
  | { kind: "squad"; id?: string }
  | { kind: "routine"; id?: string; preset?: RoutinePreset }
  | { kind: "assign"; to: Assignee; name: string }
  | { kind: "plan" };

const SAME = "same";
const NONE = "none";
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
  const setTab = useCallback((t: Tab) => { setTabState(t); nav.current(t === "agents" ? { name: "team" } : { name: "team", tab: t }); }, []);
  const root = useRef<HTMLDivElement>(null);
  // Link auf einen Agenten, Squad oder eine Routine: deren Zeile wird sichtbar, bekommt den Fokus und ist markiert
  const [target, setTarget] = useState<string | undefined>(itemID);
  useEffect(() => { setTarget(itemID); }, [itemID]);
  useEffect(() => {
    if (!target) return;
    let tries = 0;
    let frame = 0;
    const find = () => {
      const el = root.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(target)}"]`);
      if (!el) { if (tries++ < 60) frame = requestAnimationFrame(find); return; }
      el.scrollIntoView({ block: "nearest" });
      el.focus({ preventScroll: true });
    };
    find();
    return () => cancelAnimationFrame(frame);
  }, [target, tab, snap]);
  useTeamKeys(root, { tabs: TAB_IDS, onTab: useCallback((id: string) => setTab(TABS.find((t) => t.id === id)?.id ?? "agents"), [setTab]) });
  const [editing, setEditing] = useState<Editing>();
  // Etappe 7: Reiter „Memory“ auf einen Agenten beschränkt (Knopf „Memory“ an seiner Zeile)
  const [memoryOf, setMemoryOf] = useState<string>();
  // „Assign a task to …“ aus ⌘K öffnet hier den Dialog
  useEffect(() => {
    const take = () => { const c = takeAssign(); if (c) setEditing({ kind: "assign", to: c.to, name: c.name }); };
    take();
    return onAssignRequest(take);
  }, []);
  const loadError = useSnapshot(client, "agents", state.ready && !snap);

  const now = useNow(60_000);
  const agents = useMemo(() => (snap ? agentRows(snap, now) : []), [snap, now]);
  const squads = useMemo(() => (snap ? squadRows(snap) : []), [snap]);
  const work = useMemo(() => (snap ? workRows(snap) : []), [snap]);
  const working = workingCount(agents);
  // Agents → Runs: Zahl an der Leiste = offene Läufe (wartet auf dich, läuft, eingereiht)
  const [period, setPeriod] = useState("14");
  const [metric, setMetric] = useState<Metric>("runs");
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
    <div className="content" data-testid="team-screen" ref={root}>
      <TeamSidebar snap={snap} now={now} current={tab} onTab={setTab} />
      <div className="column">
        <header className="trash-head">
          <div className="trash-title">
            <h1 className="t-heading">Agents</h1>
            <p className="t-meta" data-head-count="" data-testid="team-count">{teamCount(snap)}{working ? <span className="team-working" data-testid="team-working"><PresenceDot presence="working" />{working} working</span> : null}</p>
          </div>
          {tab === "agents" ? <BasedButton label="New agent" variant="primary" keys="N" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "agent" })} disabled={!snap} /> : null}
          {tab === "squads" ? <BasedButton label="New squad" variant="primary" keys="N" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "squad" })} disabled={!snap} /> : null}
          {tab === "routines" ? <BasedButton label="New routine" variant="primary" keys="N" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "routine" })} disabled={!snap} /> : null}
          {/* Plans: „Start“ eines Entwurfs ist die primäre Aktion der Ansicht, „New plan“ daher sekundär */}
          {tab === "plans" ? <BasedButton label="New plan" variant="secondary" keys="N" icon={<Icon name="plus" size={16} />} onClick={() => setEditing({ kind: "plan" })} disabled={!snap} /> : null}
        </header>
        <ModelState context="team" ready={ui.ready} testID="team-no-model" onSetup={onNavigate} />
        {usageWarn.length ? (
          <p className="t-desc team-note team-usage-warning" data-testid="team-usage-warning">
            <span className="dot error-dot" aria-hidden="true" />
            <span>{usageWarn.map((w) => warningText(w, now)).join(" · ")}</span>
            {tab === "runtimes" ? null : <BasedButton label="See usage" variant="ghost" onClick={() => setTab("runtimes")} />}
          </p>
        ) : null}

        {tab === "agents" ? (
          <>
          {snap ? <AgentOverview snap={snap} now={now} onNavigate={onNavigate} runner={rt.runner} readOnly={state.status.state === "readonly"} />
            : loadError ?? <p className="t-desc" role="status">Loading agents…</p>}
          <ul className="team-rows" aria-label="Agents" data-testid="team-agents">
            {/* Dichtes Zeilenmuster (BasedListRow, 14.12.2026): eine Zeile je Agent, Aktionen stehen rechts. */}
            {agents.map((a) => {
              const last = a.last ? <span className="agent-last">
                  <BasedButton label="Last run" variant="ghost" ariaLabel={`Last run of ${a.name}`} onClick={() => onNavigate({ name: "agent", id: a.last!.runID })} />
                  <span className="t-desc" title={[a.detail, a.model, a.last.summary].filter(Boolean).join(" · ")}>{a.last.summary}</span>
                </span> : null;
              const showLast = a.presence === "idle" && !!last;
              return (
              <BasedListRow key={a.id} as="li" ariaLabel={a.name} title={a.name} {...(target === a.id ? { tabIndex: -1 } : {})}
                data={{ last: a.last ? "" : undefined, presence: a.presence, item: a.id, object: `agent:${a.id}`, target: target === a.id ? "" : undefined }}
                icon={<span className="team-avatar"><Icon name="agent" size={16} /><PresenceDot presence={a.presence} /></span>}
                description={<>
                  {!showLast && <span data-testid="team-agent-now">{a.now ? `${PRESENCE_LABEL[a.presence]}${a.presence === "working" ? ` · ${elapsed(now - a.now.startedAt)}` : ""} · ${a.now.title}` : `${PRESENCE_LABEL[a.presence]} · ${a.detail}${a.model ? ` · ${a.model}` : ""}`}</span>}
                  {last}
                </>}
                extra={<><Spark a={a} />{open(a.open)}</>} actionsShown="always" actions={<>
                  {a.now ? <BasedButton label="Watch" variant="ghost" ariaLabel={`Open what ${a.name} is working on`} onClick={() => onNavigate({ name: "agent", id: a.now!.runID })} /> : null}
                  {/* als Symbol: die Zeile hat in 900 × 600 keinen Platz für einen weiteren Textknopf (polish.spec) */}
                  <BasedIconButton label={`What ${a.name} remembers`} tooltip="Memory" icon={<Icon name="bulb" size={16} />} onClick={() => { setMemoryOf(a.id); setTab("memory"); }} />
                  <BasedButton label="Assign task" ariaLabel={`Assign a task to ${a.name}`} onClick={() => setEditing({ kind: "assign", to: { agentID: a.id }, name: a.name })} />
                  {a.main
                    ? <BasedButton label="Settings" variant="ghost" ariaLabel="Main agent settings" onClick={() => onNavigate({ name: "settings", page: "agents" })} />
                    : <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${a.name}`} onClick={() => setEditing({ kind: "agent", id: a.id })} />}
                </>} />
              );
            })}
          </ul>
          </>
        ) : tab === "memory" ? (
          <MemoryView client={client} snap={snap} only={memoryOf} onShowAll={() => setMemoryOf(undefined)} onNavigate={onNavigate} />
        ) : tab === "routines" ? (
          <RoutinesView target={target} client={client} snap={snap} onEdit={(t) => setEditing({ kind: "routine", ...t })} />
        ) : tab === "runtimes" ? (
          <RuntimesView rows={runtimes} now={now} usage={usage} onSetup={() => onNavigate({ name: "settings", page: "agents" })} />
        ) : tab === "runs" ? (
          <RunsBoard client={client} snap={snap} now={now} onNavigate={onNavigate} onAssign={() => setEditing({ kind: "assign", to: { agentID: MAIN_AGENT_ID }, name: "Main agent" })} tabKeys={TAB_KEYS} />
        ) : tab === "plans" ? (
          <PlansView client={client} snap={snap} planID={planID} titles={state.titles} onNavigate={onNavigate} onNewPlan={() => setEditing({ kind: "plan" })} />
        ) : tab === "analytics" ? (
          stats && heat ? <AnalyticsView a={stats} heat={heat} period={period} onPeriod={setPeriod} metric={metric} onMetric={setMetric} /> : null
        ) : squads.length === 0 ? (
          <p className="t-desc" data-testid="team-squads-empty">No squads yet.</p>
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
                </>} actionsShown="always" actions={<>
                  <BasedButton label="Assign task" ariaLabel={`Assign a task to ${q.name}`} onClick={() => setEditing({ kind: "assign", to: { squadID: q.id }, name: q.name })} />
                  <BasedButton label="Edit" variant="ghost" ariaLabel={`Edit ${q.name}`} onClick={() => setEditing({ kind: "squad", id: q.id })} />
                </>} />
            ))}
          </ul>
        )}
        {tab === "squads" && snap ? squads.map((q) => <SquadMap client={client} approvals={ui.approvals} decide={(run, call, ok) => rt.agents.approve(run, call, ok)} key={q.id} snap={snap} squadID={q.id} now={now} onNavigate={onNavigate} />) : null}

        {tab === "analytics" || tab === "plans" || tab === "runtimes" || tab === "runs" || tab === "memory" ? null : <section className="team-work" aria-label="Recent tasks">
          <h2 className="t-section">Recent tasks</h2>
          {work.length === 0 ? (
            <BasedEmpty icon={<Icon name="tasks" />} title="Nothing assigned yet" description="Assign a task to an agent or squad." testID="team-work-empty"
              action={{ label: "Assign task", onClick: () => setEditing({ kind: "assign", to: { agentID: MAIN_AGENT_ID }, name: "Main agent" }) }} />
          ) : (
            <ul className="team-rows" data-testid="team-work">
              {work.map((w) => (
                <BasedListRow key={w.runID} as="li" ariaLabel={w.title} title={w.title} data={{ status: w.status }}
                  icon={<span className={`dot${w.status === "running" ? " agent" : w.status === "failed" || w.status === "needsYou" ? " error-dot" : w.status === "done" ? " synced-dot" : ""}`} aria-hidden="true" />}
                  iconTone={w.status === "failed" || w.status === "needsYou" ? "danger" : "muted"}
                  description={`${w.who} · ${w.label}${w.result ? ` · ${w.result}` : ""}`} onDoubleClick={() => onNavigate({ name: "agent", id: w.runID })}
                  actions={<BasedButton label="Open" variant="ghost" ariaLabel={`Open ${w.title}`} onClick={() => onNavigate({ name: "agent", id: w.runID })} />} />
              ))}
            </ul>
          )}
        </section>}
        {tab === "plans" || tab === "runs"
          ? null /* PlansView und RunsBoard zeigen die Tasten, die für die Auswahl gelten */
          : tab === "runtimes" || tab === "memory"
          ? <AreaKeys testID="team-keys" hints={[{ keys: TAB_KEYS, label: "switch tab" }]} />
          : tab === "analytics"
          ? <AreaKeys testID="team-keys" hints={[{ keys: "T", label: "period" }, { keys: "M", label: "runs, cost, tokens, time" }, { keys: TAB_KEYS, label: "switch tab" }]} />
          : tab === "routines"
          // Codex-Review F12: Routinen-Zeilen haben Run now und Pause/Resume, kein Assign task
          ? <AreaKeys testID="team-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "edit" }, { keys: "R", label: "run now" }, { keys: "P", label: "pause or resume" }, { keys: "N", label: "new" }, { keys: TAB_KEYS, label: "switch tab" }]} />
          : <AreaKeys testID="team-keys" hints={[{ keys: "J / K", label: "move" }, { keys: "Enter", label: "open" }, { keys: "A", label: "assign task" }, ...(tab === "agents" && agents.some(a => a.now || a.last) ? [{ keys: "W", label: "watch or last run" }] : []), { keys: "N", label: "new" }, { keys: TAB_KEYS, label: "switch tab" }]} />}
      </div>

      {editing?.kind === "agent" && snap ? <AgentDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "squad" && snap ? <SquadDialog client={client} snap={snap} id={editing.id} onClose={() => setEditing(undefined)} /> : null}
      {editing?.kind === "routine" && snap ? <RoutineDialog client={client} snap={snap} id={editing.id} preset={editing.preset} onClose={() => setEditing(undefined)} onNavigate={onNavigate} /> : null}
      {editing?.kind === "plan" && snap ? <NewPlanDialog client={client} snap={snap} onClose={() => setEditing(undefined)} onCreated={(id) => onNavigate({ name: "team", plan: id })} /> : null}
      {editing?.kind === "assign" && snap ? (
        <AssignDialog client={client} snap={snap} to={editing.to} name={editing.name} onClose={() => setEditing(undefined)} ready={ui.ready} />
      ) : null}
    </div>
  );
}

const DOT: Record<Presence, string> = { working: "dot agent", needsYou: "dot error-dot", queued: "dot team-dot-queued", idle: "dot" };
function PresenceDot({ presence }: { presence: Presence }) {
  return <span className={DOT[presence]} data-presence-dot={presence} aria-hidden="true" />;
}

/** Sieben Tage als Balken: Höhe = Läufe des Tages (am eigenen Höchstwert gemessen), oben der fehlgeschlagene Anteil. */
function Spark({ a }: { a: AgentRow }) {
  return (
    <span className="team-spark" role="img" aria-label={a.sparkLabel} title={a.sparkLabel} data-testid="team-spark">
      {a.spark.map((d) => {
        const total = d.done + d.failed + d.other;
        return (
          <span key={d.startMs} className="team-spark-day">
            <span className="team-spark-bar" style={{ height: `${Math.round((total / a.sparkPeak) * 100)}%` }} data-empty={total ? undefined : ""}>
              {d.failed ? <span className="team-spark-failed" style={{ flexGrow: d.failed }} /> : null}
              {total - d.failed ? <span className="team-spark-ok" style={{ flexGrow: total - d.failed }} /> : null}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function AgentDialog({ client, snap, id, onClose }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; onClose: () => void }) {
  const cur = id ? snap.agents?.find((a) => a.id === id) : undefined;
  const [name, setName] = useState(cur?.name ?? "");
  const [role, setRole] = useState(cur?.data.role ?? "");
  const [instructions, setInstructions] = useState(cur?.data.instructions ?? "");
  const [model, setModel] = useState(cur?.data.model ?? SAME);
  // Skills und Verbindungen je Agent (11.12.2026): feste Skills gehen in jeden Lauf; Verbindungen schränken ein (leer = alle freigegebenen).
  const [skills, setSkills] = useState<string[]>(cur?.data.skills ?? []);
  const [conns, setConns] = useState<string[] | null>(cur ? cur.data.connections ?? null : []);
  const [skillList, setSkillList] = useState<SkillRecord[]>([]);
  const [connList, setConnList] = useState<Connection[]>([]);
  useEffect(() => {
    let alive = true;
    void new BrainClient(client).skills().then((l) => { if (alive) setSkillList(l.filter((x) => x.enabled)); }, () => undefined);
    void client.agents<Connection[]>({ op: "connections" }).then((l) => { if (alive) setConnList(l.filter((c) => c.data.enabled && c.data.exposeToAgents)); }, () => undefined);
    return () => { alive = false; };
  }, [client]);
  const toggle = (list: readonly string[], id: string, on: boolean) => (on ? [...list.filter((x) => x !== id), id] : list.filter((x) => x !== id));
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [designing, setDesigning] = useState(false);
  const [removing, setRemoving] = useState(false);
  const models = aiConfig().models().filter((m) => m.usable);
  const options = [{ id: SAME, label: "Same as main agent" }, ...models.map((m) => ({ id: m.ref, label: m.ref })), ...(model !== SAME && !models.some((m) => m.ref === model) ? [{ id: model, label: model }] : [])];
  const save = () => {
    if (busy || designing) return;
    if (!name.trim()) return setError("Give the agent a name.");
    setBusy(true);
    const input = { name, role, instructions, model: model === SAME ? "" : model, skills, connections: conns };
    client.agents(id ? { op: "updateAgent", id, patch: input } : { op: "createAgent", input }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  return (
    <>
      <BasedDialog open={!removing} onClose={onClose} title={id ? "Edit agent" : "New agent"} form busy={busy || designing} width={520} testID="team-agent-dialog" onSubmit={save}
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
        <BasedPicker label="Model" options={options} value={model} onChange={setModel} defaultValue={SAME} testID="team-agent-model" />
        <fieldset className="team-members" data-testid="team-agent-skills">
          <legend className="t-meta">Skills</legend>
          {skillList.length
            ? skillList.map((x) => <BasedCheck key={x.id} label={x.name} {...(x.description ? { description: x.description } : {})} checked={skills.includes(x.id)} onChange={(on) => setSkills((l) => toggle(l, x.id, on))} />)
            : <p className="t-meta">None available</p>}
        </fieldset>
        <fieldset className="team-members" data-testid="team-agent-connections">
          <legend className="t-meta">Connections</legend>
          {connList.length ? (
            <>
              <BasedCheck label="All connections shared with agents" checked={conns === null} onChange={(on) => setConns(on ? null : connList.map((c) => c.id))} />
              {conns !== null ? connList.map((c) => <BasedCheck key={c.id} label={c.name} checked={conns.includes(c.id)} onChange={(on) => setConns((l) => toggle(l ?? [], c.id, on))} />) : null}
            </>
          ) : <p className="t-meta">None shared</p>}
        </fieldset>
        </fieldset>
      </BasedDialog>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "agent"}?`}
        description="Completed tasks stay. The main agent takes over any squads this agent leads." actionLabel="Remove agent"
        onConfirm={async () => { await client.agents({ op: "deleteAgent", id: id! }); onClose(); }} />
    </>
  );
}

function SquadDialog({ client, snap, id, onClose }: { client: StoreClient; snap: AgentSnapshot; id?: string | undefined; onClose: () => void }) {
  const cur = id ? snap.squads?.find((q) => q.id === id) : undefined;
  const everyone = useMemo(() => agentRows(snap), [snap]);
  const [name, setName] = useState(cur?.name ?? "");
  const [leaderID, setLeaderID] = useState(cur && everyone.some((a) => a.id === cur.data.leaderID) ? cur.data.leaderID : MAIN_AGENT_ID);
  const [members, setMembers] = useState<readonly string[]>(cur?.data.memberIDs ?? []);
  const [instructions, setInstructions] = useState(cur?.data.instructions ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = () => {
    if (!name.trim()) return setError("Give the squad a name.");
    setBusy(true);
    const input = { name, leaderID, memberIDs: members.filter((m) => m !== leaderID), instructions };
    client.agents(id ? { op: "updateSquad", id, patch: input } : { op: "createSquad", input }).then(onClose, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  const others = everyone.filter((a) => a.id !== leaderID);
  return (
    <>
      <BasedDialog open={!removing} onClose={onClose} title={id ? "Edit squad" : "New squad"} form busy={busy} width={480} testID="team-squad-dialog" onSubmit={save}
        actions={<>
          {id ? <BasedButton label="Remove squad" variant="danger" onClick={() => setRemoving(true)} disabled={busy} /> : null}
          <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
          <BasedButton label={id ? "Save" : "Create squad"} variant="primary" onClick={save} busy={busy} keys="Mod+Enter" />
        </>}>
        <BasedField label="Name" value={name} onChange={(v) => { setName(v); setError(undefined); }} placeholder="Launch" autoFocus required {...(error ? { error } : {})} onEnter={save} />
        <BasedPicker label="Lead" options={everyone.map((a) => ({ id: a.id, label: a.name }))} value={leaderID} onChange={setLeaderID} testID="team-squad-lead" />
        <fieldset className="team-members" data-testid="team-squad-members">
          <legend className="t-meta">Members</legend>
          {others.length === 0 ? <p className="t-desc">Create another agent to add a member.</p> : others.map((a) => (
            <BasedCheck key={a.id} label={a.name} {...(a.main ? {} : { description: a.detail })} checked={members.includes(a.id)}
              onChange={(on) => setMembers((m) => (on ? [...m.filter((x) => x !== a.id), a.id] : m.filter((x) => x !== a.id)))} />
          ))}
        </fieldset>
        <BasedTextArea label="How this squad works" value={instructions} onChange={setInstructions} rows={3} />
      </BasedDialog>
      <BasedConfirm open={removing} onClose={() => setRemoving(false)} title={`Remove ${cur?.name ?? "squad"}?`}
        description="The agents stay, and so do the squad's finished tasks." actionLabel="Remove squad"
        onConfirm={async () => { await client.agents({ op: "deleteSquad", id: id! }); onClose(); }} />
    </>
  );
}

// Der wartende Lauf startet von selbst: tasks/runtime.ts beobachtet neue „queued“-Läufe (ein zweiter Anstoß von hier ließe ihn doppelt laufen).
// Elijá 13.12.2026 (Codex-Review F16/F23): eine Aufgabe an einen Agenten ist immer auch eine Aufgabe in Tasks – neu
// angelegt oder eine bestehende gewählt. Das Ergebnis landet dort, das Projekt reist als Kennung (brain delegate.ts).
type TaskHit = { id: string; title: string; status?: string };
function AssignDialog({ client, snap, to, name, onClose, ready }: { client: StoreClient; snap: AgentSnapshot; to: Assignee; name: string; onClose: () => void; ready: boolean }) {
  const [settings, setSettings] = useState(false);
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [task, setTask] = useState("");
  const [projectID, setProjectID] = useState(NONE);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<TaskHit[]>([]);
  const [picked, setPicked] = useState<string>();
  const listID = useId();
  const projects = snap.projects.filter((p) => p.data.status === "active");
  useEffect(() => {
    if (mode !== "existing") return;
    let alive = true;
    const t = setTimeout(() => void client.agents<TaskHit[]>({ op: "searchTasks", q, limit: 8 }).then((r) => {
      if (!alive) return;
      setHits(r);
      setPicked((cur) => (cur && r.some((h) => h.id === cur) ? cur : r[0]?.id));
    }, () => undefined), q ? 120 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [client, mode, q]);
  const send = () => {
    if (mode === "new" && !task.trim()) return setError("Say what should be done.");
    if (mode === "existing" && !picked) return setError("Choose a task.");
    setBusy(true);
    client.agents<{ status: string; message?: string }>({ op: "delegate", to, text: task, ...(mode === "existing" && picked ? { rowID: picked } : {}), ...(projectID !== NONE ? { projectID } : {}) })
      .then((r) => { if (r.status === "rejected") { setBusy(false); setError(r.message ?? "Couldn't assign the task."); } else onClose(); }, (e: unknown) => { setBusy(false); setError(message(e)); });
  };
  const move = (d: 1 | -1) => {
    const i = hits.findIndex((h) => h.id === picked);
    const next = hits[Math.max(0, Math.min(hits.length - 1, i + d))];
    if (next) setPicked(next.id);
  };
  if (settings) {
    const back = () => setSettings(false);
    return <BasedDialog key="model-settings" open title="Model settings" onClose={back} testID="assignment-settings"
      actions={<BasedButton label="Back to assignment" variant="ghost" onClick={back} />}>
      <AiSettingsSection compact />
    </BasedDialog>;
  }
  return (
    <BasedDialog open onClose={onClose} title={`Assign a task to ${name}`} form busy={busy} width={480} testID="team-assign-dialog" onSubmit={send}
      subtitle={"squadID" in to ? "The lead splits it and hands the parts to the members. The task and its result stay in Tasks." : "It runs in the background. The task and its result stay in Tasks."}
      actions={<>
        <BasedButton label="Cancel" variant="ghost" onClick={onClose} disabled={busy} />
        <BasedButton label="Assign task" variant="primary" onClick={send} busy={busy} keys="Mod+Enter" />
      </>}>
      {/* Bedienung 15.12.2026: ohne Modell scheiterte die Aufgabe sofort nach dem Zuweisen – das steht jetzt vorher da */}
      <ModelState context="assignment" ready={ready} testID="team-assign-no-model" onSetup={() => setSettings(true)} />
      <BasedSwitcher label="Which task" items={[{ id: "new", label: "New task" }, { id: "existing", label: "Existing task" }]} value={mode} onChange={(v) => { setMode(v as "new" | "existing"); setError(undefined); }} testID="team-assign-mode" />
      {mode === "new" ? (
        <BasedTextArea label="Task" value={task} onChange={(v) => { setTask(v); setError(undefined); }} rows={5} autoFocus required placeholder={"First line is the title.\nThen what should be done, and what a good result looks like."} {...(error ? { error } : {})} />
      ) : (
        <>
          <BasedField label="Find a task" type="search" value={q} onChange={setQ} autoFocus placeholder="Open tasks by title"
            onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); } }} {...(error ? { error } : {})} />
          {hits.length ? (
            <div className="backlinks-list object-picker-list" role="listbox" id={listID} aria-label="Open tasks" data-testid="team-assign-tasks">
              {hits.map((h) => <BasedLinkRow key={h.id} option selected={h.id === picked} label={h.title} {...(h.status ? { meta: h.status } : {})} icon={<Icon name="tasks" size={18} />} onClick={() => setPicked(h.id)} />)}
            </div>
          ) : <p className="t-desc">{q.trim() ? "No open task with that title." : "No open tasks yet. Switch to New task."}</p>}
          <BasedTextArea label="Also (optional)" value={task} onChange={setTask} rows={3} placeholder="Anything the agent should know beyond the task itself" />
        </>
      )}
      {projects.length ? (
        <BasedPicker label="Project" options={[{ id: NONE, label: "None" }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} value={projectID} onChange={setProjectID} defaultValue={NONE} testID="team-assign-project" />
      ) : null}
    </BasedDialog>
  );
}

function AnalyticsTable({ title, rows, testID, metric }: { title: string; rows: readonly AnalyticsRow[]; testID: string; metric: Metric }) {
  if (!rows.length) return null;
  const ranked = [...rows].sort((a, b) => metricOf(b, metric) - metricOf(a, metric) || a.name.localeCompare(b.name));
  const peak = Math.max(...ranked.map((r) => metricOf(r, metric)), 0) || 1;
  return (
    <section className="team-stats-table" aria-label={title} data-testid={testID}>
      <h2 className="t-section">{title}</h2>
      <table className="team-table">
        <thead><tr><th scope="col">Name</th><th scope="col" className="team-rank-head">Share of {METRICS.find((m) => m.id === metric)!.label.toLowerCase()}</th><th scope="col">Runs</th><th scope="col">Done</th><th scope="col">Failed</th><th scope="col">Tokens</th><th scope="col">Cost</th></tr></thead>
        <tbody>
          {ranked.map((r) => (
            <tr key={r.key}>
              <th scope="row">{r.name}</th>
              <td className="team-rank"><span className="team-rank-track" aria-hidden="true"><span className="team-rank-bar" style={{ width: `${Math.round((metricOf(r, metric) / peak) * 100)}%` }} /></span></td>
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
    { label: "Runs", value: String(a.runs) },
    { label: "Done", value: a.successRate === undefined ? String(a.done) : `${a.done} · ${Math.round(a.successRate * 100)} %` },
    { label: "Failed", value: a.failureRate === undefined || !a.failed ? String(a.failed) : `${a.failed} · ${Math.round(a.failureRate * 100)} %` },
    { label: "Run time", value: duration(a.runMs) },
    { label: "Tokens", value: compact(a.tokens) },
    { label: "Cost", value: euro(a.costEUR) },
  ];
  const bars = buckets(a, metric);
  const peak = Math.max(...bars.map((b) => b.value), 0) || 1;
  const mid = Math.floor(bars.length / 2);
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return (
    <section className="team-stats" aria-label="Analytics" data-testid="team-analytics">
      <p className="t-desc">What your agents did in the last {a.days.length} days: tasks, routines and work the main agent planned. Chats are not counted.</p>
      <div className="team-controls">
        <BasedSwitcher label="Period" items={PERIODS.map((p) => ({ id: p.id, label: p.label }))} value={period} onChange={onPeriod} testID="team-period" />
        <BasedSwitcher label="Chart shows" items={METRICS.map((m) => ({ id: m.id, label: m.label }))} value={metric} onChange={(id) => onMetric(id as Metric)} testID="team-metric" />
      </div>
      <dl className="team-tiles">
        {tiles.map((t) => (
          <div key={t.label} className="team-tile"><dt className="t-meta">{t.label}</dt><dd className="t-section">{t.value}</dd></div>
        ))}
      </dl>
      <div className="team-chart" role="img" aria-label={bucketsLabel(a, metric, bars)} data-testid="team-chart" data-dense={bars.length > 20 ? "" : undefined}>
        {bars.map((d, i) => (
          <span key={d.startMs} className="team-chart-day" data-today={d.today ? "" : undefined} title={`${d.label}: ${metricText(d.value, metric)}${d.failed ? `, ${d.failed} failed` : ""}`}>
            <span className="team-chart-track">
              <span className="team-chart-bar" style={{ height: `${Math.round((d.value / peak) * 100)}%` }}>
                {d.failed ? <span className="team-chart-failed" style={{ height: `${Math.round((d.failed / d.value) * 100)}%` }} /> : null}
              </span>
            </span>
            <span className="t-meta">{i === 0 || d.today || i === mid ? d.label : ""}</span>
          </span>
        ))}
      </div>
      {a.empty ? <p className="t-desc" data-testid="team-analytics-empty">No runs in this period yet. Assign a task or add a routine, and the numbers show up here.</p> : null}
      <AnalyticsTable title="By agent" rows={a.byAgent} testID="team-by-agent" metric={metric} />
      <AnalyticsTable title="By model" rows={a.byModel} testID="team-by-model" metric={metric} />
      {a.failures.length ? (
        <section className="team-failures" aria-label="Failures" data-testid="team-failures">
          <h2 className="t-section">Why runs failed</h2>
          <p className="t-desc">{a.failed} of {a.done + a.failed} finished runs failed{a.worst ? `, most of them with ${a.worst.name} (${a.worst.failed})` : ""}.</p>
          <div className="team-mix" role="img" aria-label={`Failure reasons: ${a.failures.map((f) => `${f.label} ${f.count}`).join(", ")}`}>
            {a.failures.map((f, i) => <span key={f.key} className="team-mix-part" data-step={i} style={{ flexGrow: f.count }} />)}
          </div>
          <ul className="team-mix-legend">
            {a.failures.map((f, i) => <li key={f.key} className="t-meta"><span className="team-mix-key" data-step={i} aria-hidden="true" />{f.label} · {f.count}</li>)}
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
