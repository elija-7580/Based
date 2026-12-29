// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich
//
// Bereich „Team“ (Elija 11.12.2026): was die Listen zeigen – rein, ohne DOM. Agenten (der Hauptagent zuerst) mit
// Rolle und dem, was gerade läuft; Squads mit Leitung und Mitgliedern; die letzten Aufgaben mit Agent und Status.
import { isFinished, untouchedIssue, waitsForUser, dependencyState, agentName, isRunFinished, resultLine, runActorName, runOwnerID, MAIN_AGENT_ID, toMs, type AgentData, type AgentSnapshot, type Rec, type RunData, type RunStatus, type SquadData } from "@based/brain";
import { dayStart } from "@based/brain/home";

/** Was ein Agent gerade tut: arbeitet, wartet auf dich, hat Wartendes, ruht. */
export type Presence = "working" | "needsYou" | "queued" | "idle";
export const PRESENCE_LABEL: Record<Presence, string> = { working: "Working", needsYou: "Needs you", queued: "Queued", idle: "Idle" };
/** Ein Tag im 7-Tage-Balken: beendete Läufe nach Ausgang. */
export interface SparkDay { startMs: number; done: number; failed: number; other: number }
export const SPARK_DAYS = 7;

export interface AgentRow {
  id: string;
  name: string;
  /** Zweite Zeile: Rolle, sonst ein Hinweis. */
  detail: string;
  leads?: { id: string; name: string; goal: string; squad?: { id: string; name: string } }[];
  model?: string;
  last?: { runID: string; summary: string };
  main: boolean;
  /** Läufe, die warten oder laufen. */
  open: number;
  presence: Presence;
  /** Der Lauf, an dem er gerade sitzt (der älteste laufende, sonst der, der auf dich wartet). */
  now?: { runID: string; title: string; startedAt: number };
  /** Läufe der letzten sieben Tage, ältester Tag zuerst. */
  spark: SparkDay[];
  sparkPeak: number;
  sparkLabel: string;
}

export interface SquadRow {
  id: string;
  name: string;
  /** „Lead: Researcher · Writer, Main agent“. */
  detail: string;
  open: number;
  /** Mitglieder (Leitung zuerst) mit dem, was sie gerade tun. */
  members: { id: string; name: string; lead: boolean; presence: Presence }[];
  working: number;
}

export interface WorkRow {
  rowID?: string;
  runID: string;
  title: string;
  /** „Researcher · Launch“ (Agent, dann Squad). */
  who: string;
  status: RunStatus;
  label: string;
  result?: string;
}

const STATUS: Record<RunStatus, string> = { queued: "Queued", running: "Running", needsYou: "Needs you", done: "Done", failed: "Failed", cancelled: "Stopped" };
export const statusLabel = (s: RunStatus) => STATUS[s] ?? s;

const isWork = (r: Rec<RunData>) => r.data.kind === "subagent" || r.data.kind === "schedule";
const openRuns = (runs: readonly Rec<RunData>[], f: (r: Rec<RunData>) => boolean) => runs.filter((r) => isWork(r) && !isRunFinished(r.data.status) && f(r)).length;

const ownerOf = (r: Rec<RunData>) => runOwnerID(r.data);

/** Präsenz eines Agenten aus seinen offenen Läufen: laufend schlägt „braucht dich“ schlägt wartend. */
export function presenceOf(runs: readonly Rec<RunData>[], agentID: string): Pick<AgentRow, "presence" | "now"> {
  const mine = runs.filter((r) => isWork(r) && ownerOf(r) === agentID && !isRunFinished(r.data.status)).sort((a, b) => toMs(a.data.startedAt) - toMs(b.data.startedAt));
  const pick = mine.find((r) => r.data.status === "running") ?? mine.find((r) => r.data.status === "needsYou");
  const presence: Presence = !mine.length ? "idle" : pick?.data.status === "running" ? "working" : pick ? "needsYou" : "queued";
  return { presence, ...(pick ? { now: { runID: pick.id, title: pick.data.title || pick.name || "Task", startedAt: toMs(pick.data.startedAt) } } : {}) };
}

/** Sieben Tage Läufe eines Agenten, nach Starttag. */
export function sparkOf(runs: readonly Rec<RunData>[], agentID: string, nowMs: number): Pick<AgentRow, "spark" | "sparkPeak" | "sparkLabel"> {
  const spark: SparkDay[] = Array.from({ length: SPARK_DAYS }, (_, i) => ({ startMs: dayStart(nowMs, i - (SPARK_DAYS - 1)), done: 0, failed: 0, other: 0 }));
  for (const r of runs) {
    if (!isWork(r) || ownerOf(r) !== agentID || r.data.loopGuard === true) continue;
    const at = toMs(r.data.startedAt);
    if (at < spark[0]!.startMs) continue;
    for (let i = spark.length - 1; i >= 0; i--) if (at >= spark[i]!.startMs) { spark[i]![r.data.status === "done" ? "done" : r.data.status === "failed" ? "failed" : "other"]++; break; }
  }
  const total = spark.reduce((n, d) => n + d.done + d.failed + d.other, 0), failed = spark.reduce((n, d) => n + d.failed, 0);
  return { spark, sparkPeak: Math.max(1, ...spark.map((d) => d.done + d.failed + d.other)), sparkLabel: `Last ${SPARK_DAYS} days: ${total} ${total === 1 ? "run" : "runs"}${failed ? `, ${failed} failed` : ""}` };
}

/** „<1 min“, „12 min“, „2 h 5 min“ – wie lange ein Lauf schon läuft. */
export function elapsed(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "<1 min";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** A Home request can wait for an answer or a model before a run exists.
 * Keep independent tool approvals and subagents visible alongside their parent. */
export function mainActivity(snap: AgentSnapshot) {
  const tracking = new Set(snap.tasks.filter((t) => t.data.state === "delegated" || t.data.waiting).map((t) => t.data.runID));
  const live = snap.runs.filter(({ id, data: r }) => !tracking.has(id) && r.kind === "main" && !r.loopGuard && !isRunFinished(r.status));
  const running = new Set(live.map((r) => r.data.taskID));
  const tasks = snap.tasks.filter(({ id, data }) => data.state !== "delegated" && !isFinished(data.state) && !untouchedIssue(data) && (waitsForUser(data) || !running.has(id)));
  const pending = new Set(tasks.map((t) => t.id));
  const runs = live.filter(({ data: r }) => !r.taskID || !pending.has(r.taskID) || !!r.approval);
  return { tasks, runs };
}

export function agentRows(snap: AgentSnapshot, nowMs = Date.now()): AgentRow[] {
  const latest = new Map<string, Rec<RunData>>();
  const finishedAt = (r: RunData) => toMs(r.endedAt ?? r.startedAt);
  for (const run of snap.runs) {
    const r = run.data;
    if ((!isWork(run) && r.kind !== "main") || r.loopGuard || !isRunFinished(r.status)) continue;
    const id = ownerOf(run);
    const previous = latest.get(id);
    if (!previous || finishedAt(previous.data) < finishedAt(r)) latest.set(id, run);
  }
  const live = (id: string) => {
    const run = latest.get(id);
    const status = { ...presenceOf(snap.runs, id), ...sparkOf(snap.runs, id, nowMs) };
    if (!run) return status;
    const r = run.data;
    const summary = [statusLabel(r.status), r.model || "Model unknown", resultLine(r.result) || r.title || run.name].join(" · ");
    return { ...status, last: { runID: run.id, summary } };
  };
  const main: AgentRow = { id: MAIN_AGENT_ID, name: "Main agent", detail: "Your conversation and project handoffs", main: true, open: openRuns(snap.runs, (r) => ownerOf(r) === MAIN_AGENT_ID), ...live(MAIN_AGENT_ID), ...(snap.main.model ? { model: snap.main.model } : {}) };
  const { tasks: pending, runs: mainRuns } = mainActivity(snap);
  main.open += pending.length + mainRuns.length;
  if (main.presence !== "working" && main.open) {
    const active = mainRuns.find((r) => r.data.status === "running");
    const approval = mainRuns.find((r) => r.data.status === "needsYou");
    const working = pending.some((t) => t.data.state === "understanding" || t.data.state === "executing");
    const needs = pending.some((t) => waitsForUser(t.data));
    main.presence = active || working ? "working" : approval || needs || main.now ? "needsYou" : "queued";
    const run = active ?? (!working ? approval : undefined);
    if (run) main.now = { runID: run.id, title: run.data.title || run.name, startedAt: toMs(run.data.startedAt) };
    else if (working) delete main.now;
  }
  const leads = new Map<string, NonNullable<AgentRow["leads"]>>();
  const squads = new Map(snap.squads?.map(s => [s.id, s]));
  for (const { id, name, data } of snap.projects ?? []) {
    const lead = data.lead;
    if (data.status !== "active" || !lead) continue;
    const squad = lead.squadID ? squads.get(lead.squadID) : undefined;
    // A former squad leader cannot accept a project on behalf of the new leader.
    if (lead.squadID !== undefined && squad?.data.leaderID !== lead.agentID) continue;
    const projects = leads.get(lead.agentID) ?? [];
    projects.push({ id, name, goal: data.goal ?? "", ...(squad ? { squad: { id: squad.id, name: squad.name } } : {}) });
    leads.set(lead.agentID, projects);
  }
  const people = (snap.agents ?? []).map((a: Rec<AgentData>): AgentRow => ({
    ...(leads.has(a.id) ? { leads: leads.get(a.id)! } : {}),
    id: a.id, name: a.name, detail: a.data.role ?? "No role yet", main: false, open: openRuns(snap.runs, (r) => r.data.agentID === a.id), ...live(a.id), ...(a.data.model ? { model: a.data.model } : {}),
  }));
  return [main, ...people.filter(a => a.leads), ...people.filter(a => !a.leads)];
}

/** Wie viele Agenten gerade arbeiten (für den Kopf). */
export const workingCount = (rows: readonly AgentRow[]) => rows.filter((r) => r.presence === "working").length;

export function squadRows(snap: AgentSnapshot): SquadRow[] {
  const agents = snap.agents ?? [];
  return (snap.squads ?? []).map((q: Rec<SquadData>) => {
    const members = q.data.memberIDs.filter((m) => m !== q.data.leaderID).map((m) => agentName(m, agents));
    const known = (id: string) => id === MAIN_AGENT_ID || agents.some((a) => a.id === id);
    const ids = [q.data.leaderID, ...q.data.memberIDs.filter((m) => m !== q.data.leaderID)].filter(known);
    const who = ids.map((id) => ({ id, name: agentName(id, agents), lead: id === q.data.leaderID, presence: presenceOf(snap.runs, id).presence }));
    return { id: q.id, name: q.name, detail: `Lead: ${agentName(q.data.leaderID, agents)} · ${members.length ? members.join(", ") : "no other members"}`, open: openRuns(snap.runs, (r) => r.data.squadID === q.id), members: who, working: who.filter((m) => m.presence === "working").length };
  });
}

/** Die letzten Aufgaben an Agenten und Squads, neueste zuerst. */
/** Die letzten Aufgaben; mit `of` nur die der Squads oder der Routinen (deren Seiten zeigen nichts Fremdes). */
export function workRows(snap: AgentSnapshot, limit = 12, of?: "squads" | "routines"): WorkRow[] {
  const agents = snap.agents ?? [], squads = snap.squads ?? [];
  return snap.runs.filter((r) => isWork(r) && r.data.loopGuard !== true && (of === "squads" ? !!r.data.squadID : of === "routines" ? r.data.kind === "schedule" : true)).sort((a, b) => b.data.startedAt - a.data.startedAt).slice(0, limit).map((r) => {
    const squad = typeof r.data.squadID === "string" ? squads.find((q) => q.id === r.data.squadID)?.name : undefined;
    return {
      runID: r.id, ...(r.data.taskRowID ? { rowID: r.data.taskRowID } : {}), title: r.data.title || r.name || "Task", who: [runActorName({ ...r.data, agentID: r.data.agentID ?? MAIN_AGENT_ID }, (id) => agentName(id, agents)), squad].filter(Boolean).join(" · "),
      status: r.data.status, label: statusLabel(r.data.status), ...(r.data.result ? { result: resultLine(r.data.result) } : {}),
    };
  });
}

/** Ein Agent im Squad-Bild: was er tut, und wie oft die Leitung ihm in sieben Tagen etwas gegeben hat. */
export interface SquadNode {
  id: string;
  name: string;
  role?: string;
  presence: Presence;
  now?: { runID: string; title: string; startedAt: number };
  /** Übergaben der Leitung an diesen Agenten (letzte sieben Tage). */
  handoffs: number;
  /** Eine Übergabe an ihn läuft oder wartet gerade. */
  live: boolean;
  /** Die neueste Übergabe (zum Öffnen). */
  lastRunID?: string;
  current?: Rec<RunData>;
  state: string;
  transfers: { id: string; from: string; title: string }[];
}
export interface SquadMap { id: string; name: string; lead: SquadNode; members: SquadNode[]; label: string }

/** Das Bild eines Squads: Leitung oben, Mitglieder darunter, Kanten = Übergaben (Läufe mit squadID und parentID). */
export function squadMap(snap: AgentSnapshot, squadID: string, nowMs = Date.now()): SquadMap | undefined {
  const q = (snap.squads ?? []).find((s) => s.id === squadID);
  if (!q) return undefined;
  const agents = snap.agents ?? [];
  const known = (id: string) => id === MAIN_AGENT_ID || agents.some((a) => a.id === id);
  const since = dayStart(nowMs, -(SPARK_DAYS - 1));
  const byID = new Map(snap.runs.map(r => [r.id, r]));
  const recent = snap.runs.filter(r => r.data.squadID === squadID && (r.data.kind !== "request" || r.data.status === "needsYou") && (!isRunFinished(r.data.status) || toMs(r.data.startedAt) >= since))
    .sort((a, b) => toMs(b.data.startedAt) - toMs(a.data.startedAt));
  const node = (id: string): SquadNode => {
    const work = recent.filter(r => ownerOf(r) === id);
    const mine = work.filter(r => !!r.data.parentID);
    const current = work.find(r => r.data.status === "needsYou") ?? work.find(r => r.data.status === "running")
      ?? work.find(r => r.data.status === "queued") ?? work[0];
    const state = !current ? "Idle" : current.data.status === "needsYou" ? "Waiting for approval"
      : current.data.status === "queued" && dependencyState(current.data, byID) === "blocked" ? "Blocked" : STATUS[current.data.status];
    const transfers = mine.map(r => {
      const parent = byID.get(r.data.parentID!);
      return { id: r.id, from: parent ? runActorName({ ...parent.data, agentID: parent.data.agentID ?? MAIN_AGENT_ID }, (id) => agentName(id, agents)) : "Earlier run", title: r.data.title || r.name };
    });
    const role = agents.find((a) => a.id === id)?.data.role;
    return {
      id, name: agentName(id, agents), ...(role ? { role } : {}), ...presenceOf(work, id), state, transfers, ...(current ? { current } : {}),
      handoffs: mine.length, live: mine.some((r) => !isRunFinished(r.data.status)), ...(mine[0] ? { lastRunID: mine[0].id } : {}),
    };
  };
  const lead = node(q.data.leaderID);
  const members = q.data.memberIDs.filter((m) => m !== q.data.leaderID && known(m)).map((m) => node(m));
  const working = [lead, ...members].filter((n) => n.presence === "working").length;
  const label = `${q.name}: lead ${lead.name} (${PRESENCE_LABEL[lead.presence].toLowerCase()}), ${members.map((m) => `${m.name} ${PRESENCE_LABEL[m.presence].toLowerCase()}, ${m.handoffs} ${m.handoffs === 1 ? "handoff" : "handoffs"}`).join("; ") || "no members"}. ${working} working.`;
  return { id: q.id, name: q.name, lead, members, label };
}

/** Offene Läufe (wie im Board): braucht dich, läuft, eingereiht; ohne Chat-Läufe und Aufträge aus Home. */
export function openRunCount(snap: AgentSnapshot): number {
  return snap.runs.filter((r) => r.data.kind !== "chat" && r.data.kind !== "request" && r.data.loopGuard !== true
    && (r.data.status === "needsYou" || r.data.status === "running" || r.data.status === "queued")).length;
}
