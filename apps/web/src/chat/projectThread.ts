// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 Elija Samuel Friedrich-Ulrich

import { MAIN_AGENT_ID, MAIN_CONVERSATION, conversationParts, isProjectTurn, teamProgress, untouchedIssue, waitsForUser, type AgentSnapshot, type ChatInfo, type ConversationTeam } from "@based/brain";

type Run = AgentSnapshot["runs"][number];
type Request = AgentSnapshot["tasks"][number];

type Entry = { key: string; request?: Request; runs: Run[]; updatedAt: number; needsYou: boolean; teamResult?: string; status?: Run["data"]["status"] };

/** Shared by the main conversation and project chat. Only the complete team can offer a follow-up. */
export function projectRunEntry(lead: Run, team?: ConversationTeam): Entry {
  const runs = [lead, ...(team?.parts ?? [])];
  const status = team?.status ?? lead.data.status;
  return { key: "run:" + lead.id, runs, status, needsYou: status === "needsYou",
    updatedAt: Math.max(...runs.map(run => run.updatedAt)), ...(team?.result && { teamResult: team.result }) };
}

/** A late update to an older assignment must not retarget a question. The caller
 *  can also pass a single selected entry to reply to a particular result. */
export function projectFollowUp(entries: readonly Entry[], projectID: string): {
  replyTo: string; agentID: string; squadID?: string; title: string;
} | undefined {
  const candidates = entries.filter(({ request, runs: [run] }) => request
    ? request.data.projectID === projectID && !request.data.githubIssue
    : run?.data.projectID === projectID && isProjectTurn(run.data));
  const started = (e: Entry) => e.request?.data.createdAt ?? e.runs[0]!.data.startedAt;
  const [latest, other] = candidates.sort((a, b) => started(b) - started(a));
  if (!latest || latest.needsYou || (other && started(other) === started(latest))) return;
  const { request, runs: [run] } = latest;
  if (request) {
    if (request.data.state !== "done" || !request.data.runID || !(request.data.answer || request.data.result)) return;
    return { replyTo: request.data.runID, agentID: MAIN_AGENT_ID, title: request.title };
  }
  if (!run || !(latest.teamResult || run.data.result?.trim()) || (latest.status ?? run.data.status) !== "done") return;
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
  // Match the same lead, project, squad and device as the runtime and the main conversation.
  for (const [id, parts] of conversationParts(snap.runs)) {
    const group = entries.get("run:" + id), lead = group?.runs[0];
    if (!group || !lead || !isProjectTurn(lead.data)) continue;
    const team = teamProgress(lead, parts.filter(part => !part.data.taskID));
    entries.set(group.key, projectRunEntry(lead, team));
    for (const part of team.parts) entries.delete("run:" + part.id);
  }
  // A lead keeps its place through a decision, parallel handoffs and late replies.
  // Existing task and inbox rows still bring outstanding decisions to the top.
  const position = (e: Entry) => !e.request && e.runs[0] && isProjectTurn(e.runs[0].data)
    ? e.runs[0].data.startedAt : e.needsYou ? Infinity : e.updatedAt;
  return [...entries.values()].sort((a, b) => position(b) - position(a) || b.updatedAt - a.updatedAt);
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
