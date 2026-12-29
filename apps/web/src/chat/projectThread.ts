// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, MAIN_CONVERSATION, untouchedIssue, waitsForUser, type AgentSnapshot, type ChatInfo } from "@based/brain";

type Run = AgentSnapshot["runs"][number];
type Request = AgentSnapshot["tasks"][number];

type Entry = { key: string; request?: Request; runs: Run[]; updatedAt: number; needsYou: boolean; status?: Run["data"]["status"] };

/** A direct message or its explicit continuation, never an internal step. */
export function isProjectTurn({ data: d }: Run) {
  return !!d.projectID && d.kind === "subagent" && !d.external && !d.squadPart && !d.taskID && !d.planID && !d.taskRowID
    && (!d.parentID || d.via === "project-reply" || d.conversation === MAIN_CONVERSATION);
}

/** A late update to an older assignment must not retarget a question. The caller
 *  can also pass a single selected entry to reply to a particular result. */
export function projectFollowUp(entries: readonly Entry[], projectID: string): {
  replyTo: string; agentID: string; squadID?: string; title: string;
} | undefined {
  const candidates = entries.filter(({ request, runs: [run] }) => request
    ? request.data.projectID === projectID && !request.data.githubIssue
    : run?.data.projectID === projectID && isProjectTurn(run));
  const started = (e: Entry) => e.request?.data.createdAt ?? e.runs[0]!.data.startedAt;
  const [latest, other] = candidates.sort((a, b) => started(b) - started(a));
  if (!latest || latest.needsYou || (other && started(other) === started(latest))) return;
  const { request, runs: [run] } = latest;
  if (request) {
    if (request.data.state !== "done" || !request.data.runID || !(request.data.answer || request.data.result)) return;
    return { replyTo: request.data.runID, agentID: MAIN_AGENT_ID, title: request.title };
  }
  if (!run?.data.result || (latest.status ?? run.data.status) !== "done") return;
  const { agentID, squadID } = run.data;
  return { replyTo: run.id, agentID, ...(squadID ? { squadID } : {}), title: run.data.title || run.name };
}

/** Match by explicit project and task IDs only. Unattached runs (including incoming requests)
 *  stay visible even if no task is present in the snapshot. */
export function projectThread(snap: Pick<AgentSnapshot, "tasks" | "runs">, projectID: string): Entry[] {
  const entries = new Map<string, Entry>();
  for (const request of snap.tasks) {
    const { updatedAt } = request.data;
    // Ein unberührtes Issue ist kein Gespräch: Es steht in Tasks, bis jemand dort einen Plan startet.
    if (request.data.projectID !== projectID || untouchedIssue(request.data)) continue;
    const key = "task:" + request.id;
    entries.set(key, { key, request, runs: [], updatedAt, needsYou: waitsForUser(request.data) });
  }
  for (const run of snap.runs) {
    if (run.data.projectID !== projectID || run.data.kind === "chat" || run.data.kind === "main") continue;
    const task = run.data.taskID && entries.get("task:" + run.data.taskID);
    const key = "run:" + run.id;
    const entry: Entry = task || { key, runs: [], updatedAt: run.updatedAt, needsYou: false, status: run.data.status };
    entry.runs.push(run);
    entry.needsYou ||= run.data.status === "needsYou";
    entry.updatedAt = Math.max(entry.updatedAt, run.updatedAt);
    if (!task) entries.set(key, entry);
  }
  // A lead and its parallel parts share one entry even when the parts sync first.
  // A follow-up also has a parent but is a new turn, never a squad part.
  for (const entry of entries.values()) {
    if (entry.request) continue;
    const part = entry.runs[0]!, d = part.data;
    if (!d.squadPart || !d.parentID || !d.squadID || d.kind !== "subagent" || d.external || d.taskID || d.conversation) continue;
    const group = entries.get("run:" + d.parentID), lead = group?.runs[0]?.data;
    if (!group || !lead || lead.kind !== "subagent" || lead.external || lead.squadPart || lead.taskID
      || d.squadID !== lead.squadID || d.deviceID !== lead.deviceID) continue;
    group.runs.push(part);
    group.updatedAt = Math.max(group.updatedAt, entry.updatedAt);
    group.needsYou ||= entry.needsYou;
    entries.delete(entry.key);
  }
  for (const group of entries.values()) {
    if (group.request || group.runs.length < 2) continue;
    const states = new Set(group.runs.map(r => r.data.status));
    group.status = group.needsYou ? "needsYou" : states.has("running") || states.has("queued") ? "running"
      : states.has("failed") ? "failed" : states.has("cancelled") ? "cancelled" : "done";
  }
  return [...entries.values()].sort((a, b) => Number(b.needsYou) - Number(a.needsYou) || b.updatedAt - a.updatedAt);
}

/** Führt die Kennung ins Gespräch mit dem Hauptagenten: es selbst oder die Mitschrift einer seiner Antworten. */
export const isTalk = (id: string | undefined, turnChats: readonly string[] = []): boolean => id !== undefined && (id === MAIN_CONVERSATION || turnChats.includes(id));

/** A run transcript is distinct from a conversation. Preserve manually pinned conversations
 *  and the currently open chat even if they originated in a run. */
export function groupChats(chats: readonly ChatInfo[], runs: readonly Run[], current?: string, /** Antworten des Hauptagenten: sie stehen in seinem Gespräch. */ turnChats: readonly string[] = []) {
  const said = new Set(turnChats);
  const transcripts = new Set(runs.flatMap(({ data }) => data.kind !== "chat" && data.chatID ? [data.chatID] : []));
  const pinned: ChatInfo[] = [];
  const recent: ChatInfo[] = [];
  const agent: ChatInfo[] = [];
  for (const c of chats) {
    if (said.has(c.id)) continue;
    if (c.pinned) pinned.push(c);
    else if (c.id !== current && transcripts.has(c.id)) agent.push(c);
    else recent.push(c);
  }
  return { pinned, recent, agent };
}
